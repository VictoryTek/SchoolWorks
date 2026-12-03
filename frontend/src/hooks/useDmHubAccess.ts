import {
  useAuthStore,
  selectIsAdmin,
  selectCanAccessDeviceManagement,
  selectCanAccessDeviceManagementElevated,
} from '../store/authStore';

/**
 * Which Device Management hub tabs the signed-in user may see. Display only — the backend is the
 * real gate. These mirror the route gates the pages had before they became hub tabs:
 * `dm` = requireDeviceManagement, `elevated` = requireDeviceManagementElevated,
 * `admin` = requireAdmin, `tech` = requireTech (admin or TECHNOLOGY level 2+). `dm` and `tech`
 * are separate groups, not nested tiers: a user can hold one without the other.
 */
export function useDmHubAccess() {
  const dm = useAuthStore(selectCanAccessDeviceManagement);
  const elevated = useAuthStore(selectCanAccessDeviceManagementElevated);
  const admin = useAuthStore(selectIsAdmin);
  const technologyLevel = useAuthStore((s) => s.user?.permLevels?.TECHNOLOGY ?? 0);
  return { dm, elevated, admin, tech: admin || technologyLevel >= 2 };
}
