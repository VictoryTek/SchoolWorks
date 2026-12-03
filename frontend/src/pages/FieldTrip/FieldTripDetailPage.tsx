/**
 * FieldTripDetailPage
 *
 * Displays full details of a single field trip request.
 * If the trip is in a pending state and the current user has sufficient permissions,
 * shows Approve and Deny action buttons.
 * Denial requires a reason (shown in a dialog).
 * Shows approval history at the bottom.
 */

import { useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Alert,
  Box,
  Button,
  Checkbox,
  Chip,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Divider,
  FormControlLabel,
  Grid,
  Paper,
  TextField,
  Typography,
} from '@mui/material';
import { PageBackButton } from '../../components/layout/PageBackButton';
import { AddToTodoButton } from '../../components/todo/AddToTodoButton';
import EditIcon from '@mui/icons-material/Edit';
import CheckCircleIcon from '@mui/icons-material/CheckCircle';
import CancelIcon from '@mui/icons-material/Cancel';
import UndoIcon from '@mui/icons-material/Undo';
import PictureAsPdfIcon from '@mui/icons-material/PictureAsPdf';
import { fieldTripService } from '../../services/fieldTrip.service';
import type { ChaperoneEntry, FieldTripRequest, FieldTripStatus, StatusChipColor } from '../../types/fieldTrip.types';
import {
  FIELD_TRIP_STATUS_LABELS,
  FIELD_TRIP_STATUS_COLORS,
} from '../../types/fieldTrip.types';
import { FieldTripApprovalStepper } from '../../components/fieldtrip/FieldTripApprovalStepper';
import { useAuthStore } from '../../store/authStore';
import { useIsMobile } from '../../hooks/useResponsive';

// ---------------------------------------------------------------------------
// Pending statuses that allow approve/deny actions
// ---------------------------------------------------------------------------

const PENDING_STATUSES = new Set([
  'PENDING_BOOKKEEPER',
  'PENDING_SUPERVISOR',
  'PENDING_ASST_DIRECTOR',
  'PENDING_DIRECTOR',
  'PENDING_FINANCE_DIRECTOR',
]);

// Statuses where the approval workflow is complete — no further approver actions are possible.
const TERMINAL_STATUSES = new Set(['APPROVED', 'DENIED']);

// Maps trip status to the permission level required to act at that stage.
const STAGE_MIN_LEVEL: Record<string, number> = {
  PENDING_BOOKKEEPER:       7,
  PENDING_SUPERVISOR:       3,
  PENDING_ASST_DIRECTOR:    4,
  PENDING_DIRECTOR:         5,
  PENDING_FINANCE_DIRECTOR: 6,
};

// Human-readable labels for each pending stage (used in informational banner).
const STAGE_LABELS: Record<string, string> = {
  PENDING_BOOKKEEPER:       'Bookkeeper',
  PENDING_SUPERVISOR:       'Supervisor',
  PENDING_ASST_DIRECTOR:    'Assistant Director of Schools',
  PENDING_DIRECTOR:         'Director of Schools',
  PENDING_FINANCE_DIRECTOR: 'Finance Director',
};

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

export function FieldTripDetailPage() {
  const navigate     = useNavigate();
  const { id }       = useParams<{ id: string }>();
  const queryClient  = useQueryClient();
  const { user }     = useAuthStore();
  const isMobile = useIsMobile();

  const [denyDialogOpen, setDenyDialogOpen]     = useState(false);
  const [approveDialogOpen, setApproveDialogOpen] = useState(false);
  const [denyReason, setDenyReason]               = useState('');
  const [approveNotes, setApproveNotes]           = useState('');
  const [boardApprovalAck, setBoardApprovalAck]   = useState(false);
  const [fundingObligationsAck, setFundingObligationsAck] = useState(false);
  const [bookkeeperAccountNumber, setBookkeeperAccountNumber] = useState('');
  const [adequateFundingAck, setAdequateFundingAck] = useState(false);
  const [showBoardApprovalNotice, setShowBoardApprovalNotice] = useState(false);
  const [actionError, setActionError]             = useState<string | null>(null);
  const [pdfLoading, setPdfLoading]               = useState(false);
  const [sendBackDialogOpen, setSendBackDialogOpen] = useState(false);
  const [sendBackReason, setSendBackReason]         = useState('');
  const [adminDeleteDialogOpen, setAdminDeleteDialogOpen] = useState(false);

  const { data: trip, isLoading, error } = useQuery<FieldTripRequest>({
    queryKey: ['field-trips', id],
    queryFn:  () => fieldTripService.getById(id!),
    enabled:  !!id,
  });

  const approveMutation = useMutation({
    mutationFn: ({
      id, notes, boardApprovalAcknowledged, fundingObligationsAcknowledged, bookkeeperAccountNumber, adequateFundingAcknowledged,
    }: {
      id: string; notes?: string; boardApprovalAcknowledged?: boolean;
      fundingObligationsAcknowledged?: boolean; bookkeeperAccountNumber?: string; adequateFundingAcknowledged?: boolean;
    }) =>
      fieldTripService.approve(id, {
        notes: notes || undefined, boardApprovalAcknowledged,
        fundingObligationsAcknowledged, bookkeeperAccountNumber: bookkeeperAccountNumber || undefined, adequateFundingAcknowledged,
      }),
    onSuccess: (updated) => {
      queryClient.invalidateQueries({ queryKey: ['field-trips', id] });
      queryClient.invalidateQueries({ queryKey: ['field-trips', 'pending-approvals'] });
      setApproveDialogOpen(false);
      setApproveNotes('');
      setBoardApprovalAck(false);
      setFundingObligationsAck(false);
      setBookkeeperAccountNumber('');
      setAdequateFundingAck(false);
      setActionError(null);
      if (updated.status === 'PENDING_DIRECTOR' && updated.isOvernightTrip) {
        setShowBoardApprovalNotice(true);
      }
    },
    onError: (err: unknown) => {
      const msg = err instanceof Error ? err.message : 'Failed to approve';
      setActionError(msg);
    },
  });

  const denyMutation = useMutation({
    mutationFn: ({ id, reason, notes }: { id: string; reason: string; notes?: string }) =>
      fieldTripService.deny(id, { reason, notes }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['field-trips', id] });
      queryClient.invalidateQueries({ queryKey: ['field-trips', 'pending-approvals'] });
      setDenyDialogOpen(false);
      setDenyReason('');
      setActionError(null);
    },
    onError: (err: unknown) => {
      const msg = err instanceof Error ? err.message : 'Failed to deny';
      setActionError(msg);
    },
  });

  const sendBackMutation = useMutation({
    mutationFn: ({ id, reason }: { id: string; reason: string }) =>
      fieldTripService.sendBack(id, { reason }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['field-trips', id] });
      queryClient.invalidateQueries({ queryKey: ['field-trips', 'pending-approvals'] });
      setSendBackDialogOpen(false);
      setSendBackReason('');
      setActionError(null);
    },
    onError: (err: unknown) => {
      const msg = err instanceof Error ? err.message : 'Failed to send back for revision';
      setActionError(msg);
    },
  });

  const adminDeleteMutation = useMutation({
    mutationFn: (tripId: string) => fieldTripService.adminDelete(tripId),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['field-trips'] });
      navigate('/field-trips');
    },
    onError: (err: unknown) => {
      const msg = err instanceof Error ? err.message : 'Failed to delete field trip request';
      setActionError(msg);
    },
  });



  // ---------------------------------------------------------------------------
  // Render guards
  // ---------------------------------------------------------------------------

  if (isLoading) {
    return (
      <Box sx={{ display: 'flex', justifyContent: 'center', py: 8 }}>
        <CircularProgress />
      </Box>
    );
  }

  if (error || !trip) {
    return (
      <Box sx={{ p: 3 }}>
        <Alert severity="error">Failed to load field trip request.</Alert>
      </Box>
    );
  }

  // ---------------------------------------------------------------------------
  // Access control for action buttons
  // ---------------------------------------------------------------------------

  const isPending        = PENDING_STATUSES.has(trip.status);
  const isOwner          = trip.submittedById === user?.id;
  const isNeedsRevision  = trip.status === 'NEEDS_REVISION';
  const isTerminal       = TERMINAL_STATUSES.has(trip.status);
  const isAdmin          = user?.roles?.includes('ADMIN') ?? false;

  // Check if this user is the correct approver for the current stage (strict equality)
  const userFieldTripsLevel    = user?.permLevels?.FIELD_TRIPS ?? 0;
  const stageMinLevel          = STAGE_MIN_LEVEL[trip.status] ?? 99;
  const isCorrectStageApprover = isAdmin || userFieldTripsLevel === stageMinLevel;

  // Check if the current user already approved at a prior stage during the CURRENT
  // submission cycle. Scoped to trip.submittedAt so it matches the backend's own
  // duplicate-approver guard (fieldTrip.service.ts approve()): resubmit() resets
  // submittedAt, so an approval from before a send-back/resubmit no longer counts
  // and the approver can act again once the trip cycles back to their stage.
  const hasAlreadyApproved = trip.approvals?.some(
    (a) =>
      a.actedById === user?.id &&
      a.action === 'APPROVED' &&
      (!trip.submittedAt || new Date(a.actedAt) >= new Date(trip.submittedAt)),
  ) ?? false;

  const showActionButtons = isPending && !isOwner && !isTerminal && !hasAlreadyApproved && isCorrectStageApprover;

  // DOS (Director of Schools) must acknowledge Board approval before approving an overnight trip
  const requiresBoardApprovalAck = trip.status === 'PENDING_DIRECTOR' && trip.isOvernightTrip;

  // Bookkeeper must confirm funding obligations are met and record the account number
  const requiresBookkeeperFields = trip.status === 'PENDING_BOOKKEEPER';

  // Finance Director must confirm the account (set by the Bookkeeper) has adequate funding
  const requiresFinanceFundingAck = trip.status === 'PENDING_FINANCE_DIRECTOR';

  // ---------------------------------------------------------------------------
  // Render helpers
  // ---------------------------------------------------------------------------

  const statusLabel  = FIELD_TRIP_STATUS_LABELS[trip.status as FieldTripStatus] ?? trip.status;
  const statusColor: StatusChipColor = FIELD_TRIP_STATUS_COLORS[trip.status as FieldTripStatus] ?? 'default';

  const tripDateStr = new Date(trip.tripDate).toLocaleDateString('en-US', {
    weekday: 'long', year: 'numeric', month: 'long', day: 'numeric',
  });

  const handleDownloadPdf = async () => {
    setPdfLoading(true);
    try {
      await fieldTripService.downloadPdf(trip.id);
    } catch {
      setActionError('Failed to generate PDF. Please try again.');
    } finally {
      setPdfLoading(false);
    }
  };

  return (
    <Box sx={{ p: { xs: 1, sm: 3 }, maxWidth: 900, mx: 'auto' }}>
      {/* Header */}
      <Box sx={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: 2, mb: 3 }}>
        <Box>
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 1 }}>
            <PageBackButton />
          </Box>
          <Typography variant={isMobile ? 'h5' : 'h4'} component="h1">{trip.destination}</Typography>
          <Typography variant="subtitle1" color="text.secondary">{tripDateStr}</Typography>
        </Box>
        <Box sx={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-end', gap: 1 }}>
          <Chip label={statusLabel} color={statusColor} sx={{ fontSize: '0.9rem', px: 1 }} />
          {trip.status === 'DRAFT' && isOwner && (
            <Button
              variant="outlined"
              startIcon={<EditIcon />}
              onClick={() => navigate(`/field-trips/${trip.id}/edit`)}
              size="small"
            >
              Edit
            </Button>
          )}
          {isNeedsRevision && isOwner && (
            <Button
              variant="outlined"
              startIcon={<EditIcon />}
              onClick={() => navigate(`/field-trips/${trip.id}/edit`)}
              size="small"
            >
              Edit &amp; Revise
            </Button>
          )}
          {/* Tech Assistants / admin only; renders nothing for anyone else */}
          <AddToTodoButton linkType="FIELD_TRIP" linkId={trip.id} label={trip.destination} />
          <Button
            variant="outlined"
            size="small"
            startIcon={pdfLoading ? <CircularProgress size={14} /> : <PictureAsPdfIcon />}
            disabled={pdfLoading}
            onClick={handleDownloadPdf}
          >
            {pdfLoading ? 'Generatingâ€¦' : 'Download PDF'}
          </Button>
        </Box>
      </Box>

      {actionError && <Alert severity="error" sx={{ mb: 2 }}>{actionError}</Alert>}

      {showBoardApprovalNotice && (
        <Alert severity="warning" sx={{ mb: 2 }} onClose={() => setShowBoardApprovalNotice(false)}>
          This is an overnight trip. It requires Board approval — please submit it to be placed on the
          agenda for the next Board meeting. A reminder email has been sent to you.
        </Alert>
      )}

      {/* Transportation CTA — shown only to the trip owner once approved but before Part A is submitted */}
      {isOwner && trip.status === 'APPROVED' && trip.transportationNeeded && !trip.transportationRequest && (
        <Alert
          severity="info"
          sx={{ mb: 2 }}
          action={
            <Button
              color="inherit"
              size="small"
              onClick={() => navigate(`/field-trips/${trip.id}/transportation`)}
            >
              Complete Form
            </Button>
          }
        >
          Your field trip has been approved. Please complete the Transportation Request form to schedule your trip.
        </Alert>
      )}

      {/* Inform user they already approved at a prior stage */}
      {isPending && !isOwner && !isTerminal && hasAlreadyApproved && (
        <Alert severity="info" sx={{ mb: 3 }}>
          You have already approved this request at a prior stage.
          A different approver is required for the current stage.
        </Alert>
      )}

      {/* Inform user it is not yet their stage to approve */}
      {isPending && !isOwner && !isTerminal && !hasAlreadyApproved && !isCorrectStageApprover && (
        <Alert severity="info" sx={{ mb: 3 }}>
          This trip is currently awaiting{' '}
          <strong>{STAGE_LABELS[trip.status] ?? trip.status}</strong> approval
          before reaching your review step. No action is required from you at this time.
        </Alert>
      )}

      {/* Action buttons for approvers */}
      {showActionButtons && (
        <Paper sx={{ p: 2, mb: 3, bgcolor: 'action.hover' }}>
          <Typography variant="subtitle2" gutterBottom>Actions</Typography>
          <Box sx={{ display: 'flex', gap: 2, flexWrap: 'wrap' }}>
            <Button
              variant="contained"
              color="success"
              startIcon={<CheckCircleIcon />}
              onClick={() => setApproveDialogOpen(true)}
            >
              Approve
            </Button>
            <Button
              variant="outlined"
              color="error"
              startIcon={<CancelIcon />}
              onClick={() => setDenyDialogOpen(true)}
            >
              Deny
            </Button>
            <Button
              variant="outlined"
              color="warning"
              startIcon={<UndoIcon />}
              onClick={() => setSendBackDialogOpen(true)}
            >
              Send Back for Revision
            </Button>
          </Box>
        </Paper>
      )}

      {/* Admin hard-delete button */}
      {isAdmin && (
        <Box sx={{ mb: 3 }}>
          <Button
            variant="outlined"
            color="error"
            onClick={() => setAdminDeleteDialogOpen(true)}
            disabled={adminDeleteMutation.isPending}
          >
            Delete (Admin)
          </Button>
        </Box>
      )}



      {/* Denial reason banner */}
      {trip.status === 'DENIED' && trip.denialReason && (
        <Alert severity="error" sx={{ mb: 3 }}>
          <strong>Denial Reason:</strong> {trip.denialReason}
        </Alert>
      )}

      {/* Approval Progress stepper */}
      <FieldTripApprovalStepper
        status={trip.status}
        approvals={trip.approvals}
        statusHistory={trip.statusHistory}
        revisionNote={trip.revisionNote}
        denialReason={trip.denialReason}
      />

      {/* Trip details */}
      <Paper sx={{ p: { xs: 1.5, sm: 3 }, mb: 3 }}>
        <Typography variant="h6" gutterBottom>Trip Information</Typography>
        <Divider sx={{ mb: 2 }} />
        <Grid container spacing={2}>
          <DetailField label="Teacher / Sponsor"   value={trip.teacherName} />
          <DetailField label="School / Building"    value={trip.schoolBuilding} />
          <DetailField label="Grade"                value={trip.gradeClass} />
          {trip.subjectArea && (
            <DetailField label="Subject Area" value={trip.subjectArea} />
          )}
          <DetailField label="Number of Students"   value={String(trip.studentCount)} />
          {trip.isSpecialProgramOrClub && (
            <DetailField label="Special Program / Club" value={trip.specialProgramClubName ?? ''} />
          )}
          <DetailField label="Overnight Trip"        value={trip.isOvernightTrip ? 'Yes' : 'No'} />
          {trip.returnDate && (
            <DetailField label="Trip End Date" value={new Date(trip.returnDate).toLocaleDateString('en-US', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric', timeZone: 'UTC' })} />
          )}
          <DetailField label="Trip Date"            value={tripDateStr} />
          <DetailField label="Destination"          value={trip.destination} />
          {trip.destinationAddress && (
            <DetailField label="Destination Address"  value={trip.destinationAddress} />
          )}
          <DetailField label="Buses Needed" value={trip.transportationNeeded ? 'Yes' : 'No'} />
          {!trip.transportationNeeded && trip.alternateTransportation && (
            <DetailField label="Student Transportation" value={trip.alternateTransportation} xs={12} />
          )}
          <DetailField label="Departure Time"       value={trip.departureTime} />
          <DetailField label="Return Time"          value={trip.returnTime} />
          <DetailField label="How is this trip an integral part of an approved course of study?" value={trip.purpose} xs={12} multiline />
          {trip.preliminaryActivities && (
            <DetailField label="Preliminary Activities" value={trip.preliminaryActivities} xs={12} multiline />
          )}
          {trip.followUpActivities && (
            <DetailField label="Follow-up Activities" value={trip.followUpActivities} xs={12} multiline />
          )}
        </Grid>
      </Paper>

      {/* Logistics */}
      <Paper sx={{ p: { xs: 1.5, sm: 3 }, mb: 3 }}>
        <Typography variant="h6" gutterBottom>Logistics & Costs</Typography>
        <Divider sx={{ mb: 2 }} />
        <Grid container spacing={2}>
          {trip.transportationNeeded && trip.transportationDetails && (
            <DetailField label="Transportation Details" value={trip.transportationDetails} xs={12} multiline />
          )}
          <DetailField label="Students Contribute" value={trip.studentsContribute ? 'Yes' : 'No'} />
          {trip.costPerStudent != null && (
            <DetailField label="Cost Per Student" value={`$${Number(trip.costPerStudent).toFixed(2)}`} />
          )}
          {trip.schoolGroupClubContribution != null && (
            <DetailField label="School/Club Contribution (Per Student)" value={`$${Number(trip.schoolGroupClubContribution).toFixed(2)}`} />
          )}
          {trip.studentContribution != null && (
            <DetailField label="Student Contribution (Per Student)" value={`$${Number(trip.studentContribution).toFixed(2)}`} />
          )}
          {trip.totalCost != null && (
            <DetailField label="Total Cost" value={`$${Number(trip.totalCost).toFixed(2)}`} />
          )}
          {trip.bookkeeperAccountNumber && (
            <DetailField label="Account Number (Bookkeeper)" value={trip.bookkeeperAccountNumber} />
          )}
          {trip.fundingSource && (
            <DetailField label="Funding Source" value={trip.fundingSource} />
          )}
          <DetailField label="Fundraiser Needed" value={trip.fundraiserNeeded ? 'Yes' : 'No'} />
          {Array.isArray(trip.fundraisers) && trip.fundraisers.length > 0 && (
            <Grid size={12}>
              <Typography variant="caption" color="text.secondary" display="block">Fundraisers</Typography>
              {trip.fundraisers.map((f, idx) => (
                <Box key={idx} sx={{ display: 'flex', alignItems: 'center', gap: 1, mt: 0.5 }}>
                  <Typography variant="body1">{f.name}</Typography>
                  <Typography variant="caption" color="text.secondary">
                    ${Number(f.projectedRevenue).toFixed(2)} projected
                  </Typography>
                </Box>
              ))}
            </Grid>
          )}
        </Grid>
      </Paper>

      {/* Additional details */}
      {(trip.chaperoneInfo || trip.chaperones || trip.emergencyContact || trip.additionalNotes ||
        trip.rainAlternateDate || trip.substituteCount != null || trip.plansForNonParticipants ||
        trip.instructionalTimeMissed || (trip.reimbursementExpenses && trip.reimbursementExpenses.length > 0) ||
        trip.overnightSafetyPrecautions) && (
        <Paper sx={{ p: { xs: 1.5, sm: 3 }, mb: 3 }}>
          <Typography variant="h6" gutterBottom>Additional Details</Typography>
          <Divider sx={{ mb: 2 }} />
          <Grid container spacing={2}>
            {trip.rainAlternateDate && (
              <DetailField
                label="Rain / Alternate Date"
                value={new Date(trip.rainAlternateDate).toLocaleDateString('en-US', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric', timeZone: 'UTC' })}
              />
            )}
            {trip.substituteCount != null && (
              <DetailField label="Substitutes Needed" value={String(trip.substituteCount)} />
            )}
            <DetailField
              label="Parental Permission Forms Received"
              value={trip.parentalPermissionReceived ? 'Yes' : 'No'}
            />
            {trip.plansForNonParticipants && (
              <DetailField label="Plans for Non-Participating Students" value={trip.plansForNonParticipants} xs={12} multiline />
            )}
            {/* Chaperones — structured list */}
            {Array.isArray(trip.chaperones) && (trip.chaperones as ChaperoneEntry[]).length > 0 && (
              <Grid size={12}>
                <Typography variant="caption" color="text.secondary" display="block">Chaperones</Typography>
                {(trip.chaperones as ChaperoneEntry[]).map((c, idx) => (
                  <Box key={idx} sx={{ display: 'flex', alignItems: 'center', gap: 1, mt: 0.5 }}>
                    <Typography variant="body1">{c.name}</Typography>
                    {c.backgroundCheckComplete
                      ? <CheckCircleIcon color="success" fontSize="small" />
                      : <CancelIcon color="disabled" fontSize="small" />}
                    <Typography variant="caption" color="text.secondary">
                      {c.backgroundCheckComplete ? 'Background check complete' : 'Background check pending'}
                    </Typography>
                  </Box>
                ))}
              </Grid>
            )}
            {/* Legacy chaperoneInfo (old records) */}
            {trip.chaperoneInfo && !(Array.isArray(trip.chaperones) && (trip.chaperones as ChaperoneEntry[]).length > 0) && (
              <DetailField label="Chaperone Info" value={trip.chaperoneInfo} xs={12} multiline />
            )}
            {trip.emergencyContact && (
              <DetailField label="Emergency Contact" value={trip.emergencyContact} />
            )}
            {trip.instructionalTimeMissed && (
              <DetailField label="Instructional Time Missed" value={trip.instructionalTimeMissed} />
            )}
            {trip.reimbursementExpenses && trip.reimbursementExpenses.length > 0 && (
              <Grid size={12}>
                <Typography variant="caption" color="text.secondary" display="block">Reimbursement Expenses</Typography>
                <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.5, mt: 0.5 }}>
                  {trip.reimbursementExpenses.map((exp) => (
                    <Chip key={exp} label={exp} size="small" />
                  ))}
                </Box>
              </Grid>
            )}
            {trip.isOvernightTrip && trip.overnightSafetyPrecautions && (
              <DetailField label="Overnight Safety Precautions" value={trip.overnightSafetyPrecautions} xs={12} multiline />
            )}
            {trip.additionalNotes && (
              <DetailField label="Additional Notes" value={trip.additionalNotes} xs={12} multiline />
            )}
          </Grid>
        </Paper>
      )}

      {/* Submitter info */}
      <Paper sx={{ p: { xs: 1.5, sm: 3 }, mb: 3 }}>
        <Typography variant="h6" gutterBottom>Submission Info</Typography>
        <Divider sx={{ mb: 2 }} />
        <Grid container spacing={2}>
          {trip.submittedBy && (
            <DetailField
              label="Submitted By"
              value={trip.submittedBy.displayName ?? `${trip.submittedBy.firstName} ${trip.submittedBy.lastName}`}
            />
          )}
          <DetailField
            label="Created"
            value={new Date(trip.createdAt).toLocaleString('en-US')}
          />
          {trip.submittedAt && (
            <DetailField
              label="Submitted"
              value={new Date(trip.submittedAt).toLocaleString('en-US')}
            />
          )}
          {trip.approvedAt && (
            <DetailField
              label="Approved"
              value={new Date(trip.approvedAt).toLocaleString('en-US')}
            />
          )}
        </Grid>
      </Paper>

      {/* Approve dialog */}
      <Dialog open={approveDialogOpen} onClose={() => setApproveDialogOpen(false)} maxWidth="sm" fullWidth fullScreen={isMobile}>
        <DialogTitle>Approve Field Trip</DialogTitle>
        <DialogContent>
          <Typography variant="body2" color="text.secondary" gutterBottom>
            You are approving the field trip to <strong>{trip.destination}</strong>.
          </Typography>
          <TextField
            fullWidth
            multiline
            minRows={2}
            label="Notes (optional)"
            value={approveNotes}
            onChange={(e) => setApproveNotes(e.target.value)}
            sx={{ mt: 2 }}
          />
          {requiresBoardApprovalAck && (
            <FormControlLabel
              sx={{ mt: 1.5 }}
              control={
                <Checkbox
                  checked={boardApprovalAck}
                  onChange={(e) => setBoardApprovalAck(e.target.checked)}
                  color="warning"
                />
              }
              label="I acknowledge that this overnight trip request has Board approval."
            />
          )}
          {requiresBookkeeperFields && (
            <>
              <FormControlLabel
                sx={{ mt: 1.5, display: 'flex' }}
                control={
                  <Checkbox
                    checked={fundingObligationsAck}
                    onChange={(e) => setFundingObligationsAck(e.target.checked)}
                  />
                }
                label="By checking this box the Group or Club has met all funding obligations required for this trip."
              />
              <TextField
                fullWidth
                label="Account Number"
                helperText="The account number that funds will be taken from"
                value={bookkeeperAccountNumber}
                onChange={(e) => setBookkeeperAccountNumber(e.target.value)}
                sx={{ mt: 1.5 }}
                required
              />
            </>
          )}
          {requiresFinanceFundingAck && (
            <>
              {trip.bookkeeperAccountNumber && (
                <Typography variant="body2" sx={{ mt: 2 }}>
                  Account Number: <strong>{trip.bookkeeperAccountNumber}</strong>
                </Typography>
              )}
              <FormControlLabel
                sx={{ mt: 1.5, display: 'flex' }}
                control={
                  <Checkbox
                    checked={adequateFundingAck}
                    onChange={(e) => setAdequateFundingAck(e.target.checked)}
                  />
                }
                label="The account has adequate funding for this trip."
              />
            </>
          )}
        </DialogContent>
        <DialogActions>
          <Button
            onClick={() => {
              setApproveDialogOpen(false);
              setBoardApprovalAck(false);
              setFundingObligationsAck(false);
              setBookkeeperAccountNumber('');
              setAdequateFundingAck(false);
            }}
          >
            Cancel
          </Button>
          <Button
            variant="contained"
            color="success"
            onClick={() => approveMutation.mutate({
              id: trip.id,
              notes: approveNotes || undefined,
              boardApprovalAcknowledged: boardApprovalAck,
              fundingObligationsAcknowledged: fundingObligationsAck,
              bookkeeperAccountNumber,
              adequateFundingAcknowledged: adequateFundingAck,
            })}
            disabled={
              approveMutation.isPending ||
              (requiresBoardApprovalAck && !boardApprovalAck) ||
              (requiresBookkeeperFields && (!fundingObligationsAck || !bookkeeperAccountNumber.trim())) ||
              (requiresFinanceFundingAck && !adequateFundingAck)
            }
          >
            {approveMutation.isPending ? <CircularProgress size={20} /> : 'Approve'}
          </Button>
        </DialogActions>
      </Dialog>

      {/* Deny dialog */}
      <Dialog open={denyDialogOpen} onClose={() => setDenyDialogOpen(false)} maxWidth="sm" fullWidth fullScreen={isMobile}>
        <DialogTitle>Deny Field Trip</DialogTitle>
        <DialogContent>
          <Typography variant="body2" color="text.secondary" gutterBottom>
            You are denying the field trip to <strong>{trip.destination}</strong>.
            A reason is required.
          </Typography>
          <TextField
            fullWidth
            multiline
            minRows={3}
            label="Reason for Denial"
            value={denyReason}
            onChange={(e) => setDenyReason(e.target.value)}
            error={denyMutation.isError && !denyReason.trim()}
            helperText={!denyReason.trim() && denyMutation.isError ? 'Reason is required' : ''}
            sx={{ mt: 2 }}
            required
          />
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setDenyDialogOpen(false)}>Cancel</Button>
          <Button
            variant="contained"
            color="error"
            onClick={() => {
              if (!denyReason.trim()) return;
              denyMutation.mutate({ id: trip.id, reason: denyReason.trim() });
            }}
            disabled={denyMutation.isPending || !denyReason.trim()}
          >
            {denyMutation.isPending ? <CircularProgress size={20} /> : 'Deny'}
          </Button>
        </DialogActions>
      </Dialog>

      {/* Send Back for Revision dialog */}
      <Dialog open={sendBackDialogOpen} onClose={() => setSendBackDialogOpen(false)} maxWidth="sm" fullWidth fullScreen={isMobile}>
        <DialogTitle>Send Back for Revision</DialogTitle>
        <DialogContent>
          <Typography variant="body2" color="text.secondary" gutterBottom>
            You are sending the field trip to <strong>{trip.destination}</strong> back for revision.
            The submitter will be notified and can edit and resubmit the request.
          </Typography>
          <TextField
            fullWidth
            multiline
            minRows={3}
            label="Reason for Revision (required)"
            value={sendBackReason}
            onChange={(e) => setSendBackReason(e.target.value)}
            error={sendBackMutation.isError && sendBackReason.trim().length < 10}
            helperText={sendBackReason.trim().length > 0 && sendBackReason.trim().length < 10 ? 'Reason must be at least 10 characters' : ''}
            sx={{ mt: 2 }}
            required
            inputProps={{ maxLength: 1000 }}
          />
        </DialogContent>
        <DialogActions>
          <Button onClick={() => { setSendBackDialogOpen(false); setSendBackReason(''); }}>Cancel</Button>
          <Button
            variant="contained"
            color="warning"
            onClick={() => {
              if (sendBackReason.trim().length < 10) return;
              sendBackMutation.mutate({ id: trip.id, reason: sendBackReason.trim() });
            }}
            disabled={sendBackMutation.isPending || sendBackReason.trim().length < 10}
          >
            {sendBackMutation.isPending ? <CircularProgress size={20} /> : 'Send Back'}
          </Button>
        </DialogActions>
      </Dialog>

      {/* Admin Delete Dialog */}
      <Dialog open={adminDeleteDialogOpen} onClose={() => setAdminDeleteDialogOpen(false)} maxWidth="xs" fullWidth fullScreen={isMobile}>
        <DialogTitle>Delete Field Trip Request (Admin)</DialogTitle>
        <DialogContent>
          <Typography>
            Are you sure you want to permanently delete this field trip request? This action cannot be undone.
          </Typography>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setAdminDeleteDialogOpen(false)} disabled={adminDeleteMutation.isPending}>
            Cancel
          </Button>
          <Button
            variant="contained"
            color="error"
            onClick={() => adminDeleteMutation.mutate(trip.id)}
            disabled={adminDeleteMutation.isPending}
            startIcon={adminDeleteMutation.isPending ? <CircularProgress size={18} /> : undefined}
          >
            Delete Permanently
          </Button>
        </DialogActions>
      </Dialog>


    </Box>
  );
}

// ---------------------------------------------------------------------------
// Helper components
// ---------------------------------------------------------------------------

interface DetailFieldProps {
  label:     string;
  value:     string;
  xs?:       number;
  multiline?: boolean;
}

function DetailField({ label, value, xs = 6, multiline }: DetailFieldProps) {
  return (
    <Grid size={{ xs: 12, sm: xs }}>
      <Typography variant="caption" color="text.secondary" display="block">
        {label}
      </Typography>
      <Typography
        variant="body1"
        sx={{ wordBreak: 'break-word', overflowWrap: 'break-word', ...(multiline ? { whiteSpace: 'pre-wrap' } : {}) }}
      >
        {value || <span style={{ color: '#9e9e9e' }}>—</span>}
      </Typography>
    </Grid>
  );
}
