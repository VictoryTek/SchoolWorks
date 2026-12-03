import { Avatar } from '@mui/material';
import { isStudentEmail, userInitials } from '../../utils/userAccount';

interface UserAvatarProps {
  user: {
    firstName?: string | null;
    lastName?: string | null;
    displayName?: string | null;
    email?: string | null;
  };
  size?: number;
}

/**
 * Initials avatar coloured by account type — students `primary`, staff `secondary`,
 * matching the Student / Staff chips on the Checkouts page.
 */
export function UserAvatar({ user, size = 32 }: UserAvatarProps) {
  return (
    <Avatar
      aria-hidden
      sx={{
        width: size,
        height: size,
        fontSize: size * 0.42,
        fontWeight: 600,
        bgcolor: isStudentEmail(user.email) ? 'primary.main' : 'secondary.main',
        color: isStudentEmail(user.email) ? 'primary.contrastText' : 'secondary.contrastText',
      }}
    >
      {userInitials(user)}
    </Avatar>
  );
}
