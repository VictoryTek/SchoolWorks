import { useAuthStore } from '../store/authStore';
import { Box } from '@mui/material';
import { DashboardGrid } from '../components/dashboard/DashboardGrid';
import { ResetLayoutButton } from '../components/dashboard/ResetLayoutButton';
import './Dashboard.css';

export const Dashboard = () => {
  const { user } = useAuthStore();

  return (
    <Box sx={{ p: { xs: 2, sm: 3 } }}>
      <div className="page-header">
        <h2 className="page-title">Welcome, {user?.firstName || user?.name}</h2>
        {user?.roleLabel && <p className="page-role-label">{user.roleLabel}</p>}
        {/* "Reset layout" shares this line so showing or hiding it never moves the cards below. */}
        <div className="page-description-row">
          <p className="page-description">School Works Management Portal</p>
          <ResetLayoutButton />
        </div>
      </div>

      <DashboardGrid />
    </Box>
  );
};
