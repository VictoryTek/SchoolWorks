/**
 * Details tab — the drawer's item summary (asset/physical/purchase/
 * assignment-summary/disposal/notes/timestamps), moved here from the
 * drawer's always-visible header block so the other tabs get full height.
 */

import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { Box, Divider, IconButton, Typography } from '@mui/material';
import CheckIcon from '@mui/icons-material/Check';
import ContentCopyIcon from '@mui/icons-material/ContentCopy';
import type { InventoryItem } from '@/types/inventory.types';
import { formatDate, formatCurrency } from '@/utils/inventoryFormatters';

interface DetailsTabProps {
  item: InventoryItem;
}

function SectionHeading({ children }: { children: ReactNode }) {
  return (
    <Typography
      variant="caption"
      sx={{
        fontWeight: 600,
        textTransform: 'uppercase',
        letterSpacing: '0.05em',
        color: 'text.secondary',
        display: 'block',
        mb: 1,
      }}
    >
      {children}
    </Typography>
  );
}

/**
 * Small copy icon. Hidden until the enclosing element (which must carry
 * `'&:hover .copy-btn': { opacity: 1 }`) is hovered; always visible on touch
 * devices, which have no hover. Shows a check for 2s after a successful copy.
 */
function CopyButton({ text }: { text: string }) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  useEffect(() => () => clearTimeout(timer.current), []);

  const handleCopy = () => {
    navigator.clipboard.writeText(text).then(() => {
      setCopied(true);
      clearTimeout(timer.current);
      timer.current = setTimeout(() => setCopied(false), 2000);
    }).catch(() => {
      // Clipboard unavailable or permission denied — nothing to confirm.
    });
  };

  return (
    <IconButton
      size="small"
      className="copy-btn"
      aria-label={copied ? 'Copied' : 'Copy'}
      title={copied ? 'Copied!' : 'Copy'}
      onClick={handleCopy}
      sx={{
        p: 0.25,
        opacity: copied ? 1 : 0,
        transition: 'opacity 0.15s ease',
        '&:focus-visible': { opacity: 1 },
        '@media (hover: none)': { opacity: 1 },
      }}
    >
      {copied ? <CheckIcon sx={{ fontSize: 16 }} /> : <ContentCopyIcon sx={{ fontSize: 16 }} />}
    </IconButton>
  );
}

function Field({
  label, value, span, copyText,
}: { label: string; value: ReactNode; span?: boolean; copyText?: string | null }) {
  // Nothing meaningful to copy for an empty value or the '—' placeholder.
  const canCopy = !!copyText && copyText !== '—';
  return (
    <Box sx={{ gridColumn: span ? '1 / -1' : undefined }}>
      <Typography variant="caption" color="text.secondary" display="block">{label}</Typography>
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 0.5, '&:hover .copy-btn': { opacity: 1 } }}>
        <Typography variant="body1" sx={{ minWidth: 0, overflowWrap: 'anywhere' }}>{value}</Typography>
        {canCopy && <CopyButton text={copyText} />}
      </Box>
    </Box>
  );
}

export default function DetailsTab({ item }: DetailsTabProps) {
  const assignedToDisplay = item.assignedToUser
    ? item.assignedToUser.displayName || `${item.assignedToUser.firstName} ${item.assignedToUser.lastName}`
    : '—';

  return (
    <Box sx={{ p: 3 }}>
      {/* Basic Info */}
      <Box sx={{ mb: 3 }}>
        <SectionHeading>Basic Info</SectionHeading>
        <Box sx={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 1.5 }}>
          <Field label="Asset Tag" value={<strong>{item.assetTag}</strong>} copyText={item.assetTag} />
          <Field label="Name" value={item.name} copyText={item.name} />
          {item.description && <Field label="Description" value={item.description} copyText={item.description} span />}
          {item.condition && <Field label="Condition" value={item.condition} copyText={item.condition} />}
        </Box>
      </Box>

      <Divider sx={{ mb: 3 }} />

      {/* Physical Info */}
      <Box sx={{ mb: 3 }}>
        <SectionHeading>Physical Info</SectionHeading>
        <Box sx={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 1.5 }}>
          <Field label="Brand" value={item.brand?.name || '—'} copyText={item.brand?.name} />
          <Field label="Model" value={item.model?.name || '—'} copyText={item.model?.name} />
          <Field label="Category" value={item.category?.name || '—'} copyText={item.category?.name} />
          <Field label="Serial #" value={<span style={{ fontFamily: 'monospace' }}>{item.serialNumber || '—'}</span>} copyText={item.serialNumber} />
        </Box>
      </Box>

      <Divider sx={{ mb: 3 }} />

      {/* Purchase Info */}
      <Box sx={{ mb: 3 }}>
        <SectionHeading>Purchase Info</SectionHeading>
        <Box sx={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 1.5 }}>
          <Field label="Vendor" value={item.vendor?.name || '—'} copyText={item.vendor?.name} />
          <Field label="PO #" value={<span style={{ fontFamily: 'monospace' }}>{item.poNumber || '—'}</span>} copyText={item.poNumber} />
          <Field label="Purchase Price" value={formatCurrency(item.purchasePrice)} copyText={formatCurrency(item.purchasePrice)} />
          <Field label="Purchase Date" value={formatDate(item.purchaseDate)} copyText={formatDate(item.purchaseDate)} />
          <Field label="Funding Source" value={item.fundingSource || '—'} copyText={item.fundingSource} span />
        </Box>
      </Box>

      <Divider sx={{ mb: 3 }} />

      {/* Assignment Info */}
      <Box sx={{ mb: 3 }}>
        <SectionHeading>Assignment Info</SectionHeading>
        <Box sx={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 1.5 }}>
          <Field
            label="Assigned To"
            value={<span style={!item.assignedToUser ? { color: 'var(--slate-400, #94a3b8)' } : undefined}>{assignedToDisplay}</span>}
            copyText={assignedToDisplay}
          />
          <Field label="Campus / Location" value={item.officeLocation?.name || '—'} copyText={item.officeLocation?.name} />
          <Field label="Room" value={item.room?.name || '—'} copyText={item.room?.name} />
        </Box>
      </Box>

      {/* Disposal Info (only if disposed) */}
      {item.isDisposed && (
        <>
          <Divider sx={{ mb: 3 }} />
          <Box sx={{ mb: 3 }}>
            <SectionHeading>Disposal Info</SectionHeading>
            <Box sx={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 1.5 }}>
              <Field label="Disposal Date" value={formatDate(item.disposedDate || item.disposalDate)} copyText={formatDate(item.disposedDate || item.disposalDate)} />
              <Field label="Disposal Reason" value={item.disposedReason || '—'} copyText={item.disposedReason} span />
            </Box>
          </Box>
        </>
      )}

      {/* Notes */}
      {item.notes && (
        <>
          <Divider sx={{ mb: 3 }} />
          <Box sx={{ mb: 3, '&:hover .copy-btn': { opacity: 1 } }}>
            <Box sx={{ display: 'flex', alignItems: 'flex-start', gap: 0.5 }}>
              <SectionHeading>Notes</SectionHeading>
              <CopyButton text={item.notes} />
            </Box>
            <Typography variant="body2" color="text.secondary" sx={{ whiteSpace: 'pre-wrap' }}>
              {item.notes}
            </Typography>
          </Box>
        </>
      )}

      {/* Timestamps */}
      <Divider sx={{ mb: 2 }} />
      <Box sx={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 1 }}>
        <Field
          label="Created"
          value={<Typography component="span" variant="body2" color="text.secondary">{formatDate(item.createdAt)}</Typography>}
          copyText={formatDate(item.createdAt)}
        />
        <Field
          label="Last Updated"
          value={<Typography component="span" variant="body2" color="text.secondary">{formatDate(item.updatedAt)}</Typography>}
          copyText={formatDate(item.updatedAt)}
        />
      </Box>
    </Box>
  );
}
