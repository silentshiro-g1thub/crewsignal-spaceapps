import {
  EncryptedVaultEnvelopeSchema,
  type EncryptedVaultEnvelope,
} from '@crewsignal/shared';
import type { ClockPort, CryptoPort, VaultMetadata, VaultMetadataStore, VaultStatus } from './ports';
import { SystemClock } from './ports';

export const DEFAULT_PBKDF2_ITERATIONS = 600_000;
export const MIN_PBKDF2_ITERATIONS = 100_000;
export const DEFAULT_AUTO_LOCK_MINUTES = 15;
const SALT_BYTES = 16;
const IV_BYTES = 12;
const KEY_LENGTH_BITS = 256;
const MS_PER_MINUTE = 60_000;
const VAULT_VERIFIER_SENTINEL = JSON.stringify({ crewsignal: 'vault-verifier-v1' });

interface SubtleCryptoLike {
  importKey(
    format: 'raw',
    keyData: Uint8Array,
    algorithm: string | { name: string },
    extractable: boolean,
    keyUsages: string[],
  ): Promise<unknown>;
  deriveKey(
    algorithm: {
      name: 'PBKDF2';
      salt: Uint8Array;
      iterations: number;
      hash: 'SHA-256';
    },
    baseKey: unknown,
    derivedKeyType: { name: 'AES-GCM'; length: number },
    extractable: boolean,
    keyUsages: string[],
  ): Promise<unknown>;
  encrypt(
    algorithm: { name: 'AES-GCM'; iv: Uint8Array },
    key: unknown,
    data: Uint8Array,
  ): Promise<ArrayBuffer>;
  decrypt(
    algorithm: { name: 'AES-GCM'; iv: Uint8Array },
    key: unknown,
    data: Uint8Array,
  ): Promise<ArrayBuffer>;
}

interface CryptoLike {
  subtle?: SubtleCryptoLike;
  getRandomValues<T extends Uint8Array>(array: T): T;
}

export class VaultLockedError extends Error {
  constructor(message = 'Vault is locked. Unlock with your passphrase to continue.') {
    super(message);
    this.name = 'VaultLockedError';
  }
}

export class VaultCryptoError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'VaultCryptoError';
  }
}

export interface WebCryptoVaultOptions {
  clock?: ClockPort;
  /** PBKDF2-SHA256 iterations (defaults to 600,000; must be >= 100,000). */
  iterations?: number;
  /** Idle minutes before auto-locking the in-memory session key (default 15). */
  autoLockMinutes?: number;
  /** Optional persistent metadata store (salt, iterations, verification envelope). */
  metadataStore?: VaultMetadataStore;
}

const BASE64_ALPHABET =
  'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

function encodeUtf8(text: string): Uint8Array {
  const bytes: number[] = [];
  for (let i = 0; i < text.length; i++) {
    let code = text.charCodeAt(i);
    if (code < 0x80) {
      bytes.push(code);
    } else if (code < 0x800) {
      bytes.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f));
    } else if (code >= 0xd800 && code <= 0xdbff && i + 1 < text.length) {
      const next = text.charCodeAt(++i);
      const cp = 0x10000 + (((code & 0x3ff) << 10) | (next & 0x3ff));
      bytes.push(
        0xf0 | (cp >> 18),
        0x80 | ((cp >> 12) & 0x3f),
        0x80 | ((cp >> 6) & 0x3f),
        0x80 | (cp & 0x3f),
      );
    } else {
      bytes.push(
        0xe0 | (code >> 12),
        0x80 | ((code >> 6) & 0x3f),
        0x80 | (code & 0x3f),
      );
    }
  }
  return new Uint8Array(bytes);
}

function decodeUtf8(bytes: Uint8Array): string {
  let out = '';
  let i = 0;
  while (i < bytes.length) {
    const b1 = bytes[i++] ?? 0;
    if (b1 < 0x80) {
      out += String.fromCharCode(b1);
    } else if (b1 >= 0xc0 && b1 < 0xe0) {
      const b2 = bytes[i++] ?? 0;
      out += String.fromCharCode(((b1 & 0x1f) << 6) | (b2 & 0x3f));
    } else if (b1 >= 0xe0 && b1 < 0xf0) {
      const b2 = bytes[i++] ?? 0;
      const b3 = bytes[i++] ?? 0;
      out += String.fromCharCode(
        ((b1 & 0x0f) << 12) | ((b2 & 0x3f) << 6) | (b3 & 0x3f),
      );
    } else {
      const b2 = bytes[i++] ?? 0;
      const b3 = bytes[i++] ?? 0;
      const b4 = bytes[i++] ?? 0;
      const cp =
        (((b1 & 0x07) << 18) |
          ((b2 & 0x3f) << 12) |
          ((b3 & 0x3f) << 6) |
          (b4 & 0x3f)) -
        0x10000;
      out += String.fromCharCode(0xd800 + (cp >> 10), 0xdc00 + (cp & 0x3ff));
    }
  }
  return out;
}

function toBase64(bytes: Uint8Array): string {
  let result = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const b1 = bytes[i] ?? 0;
    const b2 = bytes[i + 1] ?? 0;
    const b3 = bytes[i + 2] ?? 0;
    const triple = (b1 << 16) | (b2 << 8) | b3;
    result += BASE64_ALPHABET[(triple >> 18) & 0x3f];
    result += BASE64_ALPHABET[(triple >> 12) & 0x3f];
    result += i + 1 < bytes.length ? BASE64_ALPHABET[(triple >> 6) & 0x3f] : '=';
    result += i + 2 < bytes.length ? BASE64_ALPHABET[triple & 0x3f] : '=';
  }
  return result;
}

function fromBase64(input: string): Uint8Array {
  const clean = input.replace(/\s+/g, '');
  if (clean.length === 0 || clean.length % 4 !== 0) {
    throw new VaultCryptoError('Invalid base64 payload in encrypted envelope.');
  }
  const bytes: number[] = [];
  for (let i = 0; i < clean.length; i += 4) {
    const c1 = BASE64_ALPHABET.indexOf(clean[i] ?? '');
    const c2 = BASE64_ALPHABET.indexOf(clean[i + 1] ?? '');
    const ch3 = clean[i + 2];
    const ch4 = clean[i + 3];
    const c3 = ch3 === '=' ? 0 : BASE64_ALPHABET.indexOf(ch3 ?? '');
    const c4 = ch4 === '=' ? 0 : BASE64_ALPHABET.indexOf(ch4 ?? '');
    if (c1 < 0 || c2 < 0 || c3 < 0 || c4 < 0) {
      throw new VaultCryptoError('Invalid base64 characters in encrypted envelope.');
    }
    const triple = (c1 << 18) | (c2 << 12) | (c3 << 6) | c4;
    bytes.push((triple >> 16) & 0xff);
    if (ch3 !== '=') bytes.push((triple >> 8) & 0xff);
    if (ch4 !== '=') bytes.push(triple & 0xff);
  }
  return new Uint8Array(bytes);
}

function getCrypto(): { subtle: SubtleCryptoLike; getRandomValues: CryptoLike['getRandomValues'] } {
  const c = (globalThis as { crypto?: CryptoLike }).crypto;
  if (!c || !c.subtle || typeof c.getRandomValues !== 'function') {
    throw new VaultCryptoError(
      'Web Crypto API (globalThis.crypto.subtle) is unavailable in this environment.',
    );
  }
  return { subtle: c.subtle, getRandomValues: c.getRandomValues.bind(c) };
}

/**
 * Passphrase-derived vault using Web Crypto PBKDF2-SHA256 + AES-256-GCM.
 * Keeps derived keys strictly in memory and never logs passphrases, keys, or plaintext.
 */
export class WebCryptoVault implements CryptoPort {
  private readonly clock: ClockPort;
  private readonly iterations: number;
  private readonly metadataStore?: VaultMetadataStore;
  private autoLockMinutes: number;
  private persistedMeta: VaultMetadata | null = null;
  private sessionKey: unknown | null = null;
  private sessionSalt: Uint8Array | null = null;
  private sessionIterations: number;
  private lastActivityAtMs: number | null = null;
  private lockedReason: VaultStatus['lockedReason'] = 'initial';

  constructor(options?: WebCryptoVaultOptions) {
    this.clock = options?.clock ?? new SystemClock();
    this.metadataStore = options?.metadataStore;
    const requested = options?.iterations ?? DEFAULT_PBKDF2_ITERATIONS;
    if (!Number.isInteger(requested) || requested < MIN_PBKDF2_ITERATIONS) {
      throw new VaultCryptoError(
        `PBKDF2 iterations must be an integer >= ${MIN_PBKDF2_ITERATIONS}.`,
      );
    }
    this.iterations = requested;
    this.sessionIterations = requested;
    this.autoLockMinutes = this.normalizeAutoLockMinutes(
      options?.autoLockMinutes ?? DEFAULT_AUTO_LOCK_MINUTES,
    );
  }

  private normalizeAutoLockMinutes(minutes: number): number {
    if (!Number.isFinite(minutes) || minutes < 1) {
      throw new VaultCryptoError('autoLockMinutes must be a finite number >= 1.');
    }
    return minutes;
  }

  private async deriveAesKey(
    passphrase: string,
    salt: Uint8Array,
    iterations: number,
  ): Promise<unknown> {
    if (typeof passphrase !== 'string' || passphrase.length === 0) {
      throw new VaultCryptoError('Passphrase cannot be empty.');
    }
    const { subtle } = getCrypto();
    const baseKey = await subtle.importKey(
      'raw',
      encodeUtf8(passphrase),
      'PBKDF2',
      false,
      ['deriveKey'],
    );
    return subtle.deriveKey(
      {
        name: 'PBKDF2',
        salt,
        iterations,
        hash: 'SHA-256',
      },
      baseKey,
      { name: 'AES-GCM', length: KEY_LENGTH_BITS },
      false,
      ['encrypt', 'decrypt'],
    );
  }

  isConfigured(): boolean {
    return this.persistedMeta !== null;
  }

  async hydrateMetadata(): Promise<boolean> {
    if (!this.metadataStore) {
      return this.persistedMeta !== null;
    }
    const loaded = await this.metadataStore.load();
    this.persistedMeta = loaded;
    if (loaded) {
      this.sessionIterations = loaded.iterations;
    }
    return loaded !== null;
  }

  async resetMetadata(): Promise<void> {
    this.wipeSessionKey();
    this.persistedMeta = null;
    this.sessionIterations = this.iterations;
    if (this.metadataStore) {
      await this.metadataStore.clear();
    }
  }

  isUnlocked(): boolean {
    if (this.sessionKey === null) return false;
    if (this.checkAutoLock()) return false;
    return true;
  }

  getStatus(): VaultStatus {
    const unlocked = this.isUnlocked();
    return {
      unlocked,
      configured: this.isConfigured(),
      autoLockMinutes: this.autoLockMinutes,
      lastActivityAtMs: this.lastActivityAtMs,
      lockedReason: unlocked ? undefined : this.lockedReason,
      iterations: this.sessionIterations,
    };
  }

  async unlock(passphrase: string): Promise<void> {
    const existingMeta = this.metadataStore
      ? await this.metadataStore.load()
      : this.persistedMeta;

    if (existingMeta) {
      const salt = fromBase64(existingMeta.saltBase64);
      const iterations = existingMeta.iterations;
      const key = await this.deriveAesKey(passphrase, salt, iterations);
      // Verify the derived key against the persisted sentinel envelope before unlocking.
      const verifierText = await this.decryptWithKey(key, existingMeta.verificationEnvelope);
      if (verifierText !== VAULT_VERIFIER_SENTINEL) {
        throw new VaultCryptoError(
          'Vault verification failed. The passphrase may be incorrect or vault metadata was modified.',
        );
      }
      this.persistedMeta = existingMeta;
      this.sessionKey = key;
      this.sessionSalt = salt;
      this.sessionIterations = iterations;
      this.lastActivityAtMs = this.clock.nowMs();
      this.lockedReason = undefined;
      return;
    }

    const { getRandomValues } = getCrypto();
    const salt = new Uint8Array(SALT_BYTES);
    getRandomValues(salt);
    const key = await this.deriveAesKey(passphrase, salt, this.iterations);
    const verificationEnvelope = await this.encryptWithKey(
      key,
      salt,
      this.iterations,
      VAULT_VERIFIER_SENTINEL,
    );
    const nowIso = this.clock.nowIso();
    const meta: VaultMetadata = {
      format: 'crewsignal-vault-meta-v1',
      algorithm: 'AES-GCM',
      kdf: 'PBKDF2',
      hash: 'SHA-256',
      iterations: this.iterations,
      saltBase64: toBase64(salt),
      verificationEnvelope,
      createdAtUtc: nowIso,
      updatedAtUtc: nowIso,
    };
    if (this.metadataStore) {
      await this.metadataStore.save(meta, (json) => this.encryptWithKey(key, salt, this.iterations, json));
    }
    this.persistedMeta = meta;
    this.sessionKey = key;
    this.sessionSalt = salt;
    this.sessionIterations = this.iterations;
    this.lastActivityAtMs = this.clock.nowMs();
    this.lockedReason = undefined;
  }

  lock(): void {
    this.sessionKey = null;
    this.sessionSalt = null;
    this.lastActivityAtMs = null;
    this.lockedReason = 'manual_lock';
  }

  wipeSessionKey(): void {
    if (this.sessionSalt) {
      this.sessionSalt.fill(0);
    }
    this.sessionKey = null;
    this.sessionSalt = null;
    this.lastActivityAtMs = null;
    this.lockedReason = 'key_wiped';
  }

  touchActivity(): void {
    if (this.sessionKey !== null) {
      this.lastActivityAtMs = this.clock.nowMs();
    }
  }

  checkAutoLock(): boolean {
    if (this.sessionKey === null || this.lastActivityAtMs === null) {
      return false;
    }
    const elapsedMs = this.clock.nowMs() - this.lastActivityAtMs;
    if (elapsedMs >= this.autoLockMinutes * MS_PER_MINUTE) {
      if (this.sessionSalt) {
        this.sessionSalt.fill(0);
      }
      this.sessionKey = null;
      this.sessionSalt = null;
      this.lastActivityAtMs = null;
      this.lockedReason = 'auto_lock';
      return true;
    }
    return false;
  }

  getAutoLockMinutes(): number {
    return this.autoLockMinutes;
  }

  setAutoLockMinutes(minutes: number): void {
    this.autoLockMinutes = this.normalizeAutoLockMinutes(minutes);
  }

  private async encryptWithKey(
    key: unknown,
    salt: Uint8Array,
    iterations: number,
    plaintextJson: string,
  ): Promise<EncryptedVaultEnvelope> {
    const { subtle, getRandomValues } = getCrypto();
    const iv = new Uint8Array(IV_BYTES);
    getRandomValues(iv);
    const cipherBuffer = await subtle.encrypt(
      { name: 'AES-GCM', iv },
      key,
      encodeUtf8(plaintextJson),
    );
    return EncryptedVaultEnvelopeSchema.parse({
      format: 'crewsignal-vault-v1',
      algorithm: 'AES-GCM',
      kdf: 'PBKDF2',
      hash: 'SHA-256',
      iterations,
      saltBase64: toBase64(salt),
      ivBase64: toBase64(iv),
      ciphertextBase64: toBase64(new Uint8Array(cipherBuffer)),
      createdAtUtc: this.clock.nowIso(),
    });
  }

  private async decryptWithKey(
    key: unknown,
    envelope: EncryptedVaultEnvelope,
  ): Promise<string> {
    const { subtle } = getCrypto();
    const iv = fromBase64(envelope.ivBase64);
    const ciphertext = fromBase64(envelope.ciphertextBase64);
    try {
      const plainBuffer = await subtle.decrypt({ name: 'AES-GCM', iv }, key, ciphertext);
      return decodeUtf8(new Uint8Array(plainBuffer));
    } catch {
      throw new VaultCryptoError(
        'Decryption failed. The passphrase may be incorrect or the encrypted data was modified.',
      );
    }
  }

  async encryptPayload(plaintextJson: string): Promise<EncryptedVaultEnvelope> {
    if (!this.isUnlocked() || !this.sessionKey || !this.sessionSalt) {
      throw new VaultLockedError();
    }
    this.touchActivity();
    return this.encryptWithKey(
      this.sessionKey,
      this.sessionSalt,
      this.sessionIterations,
      plaintextJson,
    );
  }

  async decryptPayload(envelope: EncryptedVaultEnvelope): Promise<string> {
    if (!this.isUnlocked() || !this.sessionKey) {
      throw new VaultLockedError();
    }
    const parsed = EncryptedVaultEnvelopeSchema.parse(envelope);
    this.touchActivity();
    return this.decryptWithKey(this.sessionKey, parsed);
  }

  async sealBackup(
    plaintextJson: string,
    passphrase: string,
  ): Promise<EncryptedVaultEnvelope> {
    const { getRandomValues } = getCrypto();
    const salt = new Uint8Array(SALT_BYTES);
    getRandomValues(salt);
    const key = await this.deriveAesKey(passphrase, salt, this.iterations);
    return this.encryptWithKey(key, salt, this.iterations, plaintextJson);
  }

  async openBackup(
    envelope: EncryptedVaultEnvelope,
    passphrase: string,
  ): Promise<string> {
    const parsed = EncryptedVaultEnvelopeSchema.parse(envelope);
    const salt = fromBase64(parsed.saltBase64);
    const key = await this.deriveAesKey(passphrase, salt, parsed.iterations);
    return this.decryptWithKey(key, parsed);
  }

  formatRecoveryGuidance(): string {
    return [
      'CrewSignal cannot recover a forgotten vault passphrase because encryption keys are derived locally and never uploaded or stored.',
      'To protect your records, store your passphrase in a trusted password manager or keep a printed copy in a secure location.',
      'If you lose access to the passphrase, you can still restore an unencrypted JSON backup if you previously saved one, or start a new local workspace.',
    ].join(' ');
  }
}
