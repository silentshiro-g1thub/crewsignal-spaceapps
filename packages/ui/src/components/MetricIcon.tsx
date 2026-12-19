import type { MetricId } from '@crewsignal/shared';
import {
  Activity, Bike, Droplet, GlassWater, HeartPulse, Moon, Scale, Smile,
  Thermometer, Wind, BatteryMedium, Waves, type LucideIcon,
} from 'lucide-react';

const icons: Record<MetricId, LucideIcon> = {
  heart_rate: HeartPulse,
  blood_pressure: Activity,
  blood_glucose: Droplet,
  body_temperature: Thermometer,
  sleep: Moon,
  mood: Smile,
  oxygen_saturation: Waves,
  respiratory_rate: Wind,
  fluid_intake: GlassWater,
  physical_activity: Bike,
  body_weight: Scale,
  fatigue: BatteryMedium,
};

export function MetricIcon({ id }: { id: MetricId }) {
  const Icon = icons[id];
  return (
    <span className="cs-metric-icon" data-metric={id} aria-hidden="true">
      <Icon size={21} strokeWidth={1.9} />
    </span>
  );
}
