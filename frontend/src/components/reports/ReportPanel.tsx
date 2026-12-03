/** A titled card for one report section, with an optional description and an Export CSV action. */

import { Box, Button, Card, CardContent, Typography } from '@mui/material';
import DownloadIcon from '@mui/icons-material/Download';

interface ReportPanelProps {
  title: string;
  description?: string;
  /** When set, shows an "Export CSV" button. */
  onExport?: () => void;
  /** Disable the export when there is nothing to export. */
  exportDisabled?: boolean;
  children: React.ReactNode;
}

export function ReportPanel({ title, description, onExport, exportDisabled, children }: ReportPanelProps) {
  return (
    <Card sx={{ height: '100%' }}>
      <CardContent>
        <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 1, flexWrap: 'wrap' }}>
          <Box sx={{ minWidth: 0 }}>
            <Typography variant="subtitle1" component="h2" fontWeight={600}>{title}</Typography>
            {description && <Typography variant="body2" color="text.secondary">{description}</Typography>}
          </Box>
          {onExport && (
            <Button size="small" startIcon={<DownloadIcon />} onClick={onExport} disabled={exportDisabled}>
              Export CSV
            </Button>
          )}
        </Box>
        <Box sx={{ mt: 1.5 }}>{children}</Box>
      </CardContent>
    </Card>
  );
}
