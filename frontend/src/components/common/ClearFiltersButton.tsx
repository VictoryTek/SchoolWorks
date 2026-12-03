import { Button } from '@mui/material';

interface ClearFiltersButtonProps {
  /** True when any filter differs from its default; the button is hidden otherwise. */
  active: boolean;
  onClear: () => void;
  label?: string;
}

export function ClearFiltersButton({ active, onClear, label = 'Clear Filters' }: ClearFiltersButtonProps) {
  if (!active) return null;
  return (
    <Button size="small" variant="text" onClick={onClear}>
      {label}
    </Button>
  );
}

export default ClearFiltersButton;
