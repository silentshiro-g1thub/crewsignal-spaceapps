import React from 'react';
import { AppShell } from '../components/AppShell';
import { useCrewSignal } from '../context/CrewSignalContext';
import { CheckInRoute } from './CheckInRoute';
import { InsightsRoute } from './InsightsRoute';
import { MoreRoute } from './MoreRoute';
import { TodayRoute } from './TodayRoute';
import { TrendsRoute } from './TrendsRoute';

export { TodayRoute } from './TodayRoute';
export { CheckInRoute } from './CheckInRoute';
export { TrendsRoute } from './TrendsRoute';
export { InsightsRoute } from './InsightsRoute';
export { MoreRoute } from './MoreRoute';

export const CrewSignalApp: React.FC = () => {
  const { route, activeWorkspace, vaultLockVersion } = useCrewSignal();

  let content: React.ReactNode = null;
  if (route === 'today') content = React.createElement(TodayRoute);
  else if (route === 'check_in') content = React.createElement(CheckInRoute);
  else if (route === 'trends') content = React.createElement(TrendsRoute, { key: [activeWorkspace?.workspaceId, vaultLockVersion].join("/") });
  else if (route === 'insights') content = React.createElement(InsightsRoute);
  else if (route === 'more') content = React.createElement(MoreRoute, { key: [activeWorkspace?.workspaceId, vaultLockVersion].join("/") });

  return React.createElement(AppShell, null, content);
};
