import { useReducer, useCallback, useState, useEffect, useRef } from 'react';
import {
  Alert,
  AlertTitle,
  Box,
  Button,
  Chip,
  CircularProgress,
  Dialog,
  DialogContent,
  DialogTitle,
  Divider,
  IconButton,
  Paper,
  Step,
  StepLabel,
  Stepper,
  Typography,
} from '@mui/material';
import CloseIcon from '@mui/icons-material/Close';
import ArrowBackIcon from '@mui/icons-material/ArrowBack';
import { useIsMobile } from '../../hooks/useResponsive';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import WizardStep1LinkAndDate from '../../pages/DeviceManagement/wizard/WizardStep1LinkAndDate';
import WizardStep2DamageDetails from '../../pages/DeviceManagement/wizard/WizardStep2DamageDetails';
import WizardStep4DeviceExchange from '../../pages/DeviceManagement/wizard/WizardStep4DeviceExchange';
import CreateInvoiceDialog from '../DeviceManagement/CreateInvoiceDialog';
import { damageIncidentService } from '../../services/damageIncident.service';
import { userService } from '../../services/userService';
import workOrderCategoryService from '../../services/workOrderCategoryService';
import { useQuickFix } from '../../hooks/mutations/useWorkOrderMutations';
import { DAMAGE_TYPES, SEVERITIES, goesStraightToInvoice } from '../DeviceManagement/damageOptions';
import {
  Step1Schema,
  Step2Schema,
} from '../../pages/DeviceManagement/wizard/wizardSchemas';
import type {
  Step1Values,
  Step2Values,
} from '../../pages/DeviceManagement/wizard/wizardSchemas';
import type { DamageIncident } from '../../types/damageIncident.types';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

interface WizardState {
  step1:          Partial<Step1Values>;
  step2:          Partial<Step2Values>;
  errors1:        Partial<Record<keyof Step1Values, string>>;
  errors2:        Partial<Record<keyof Step2Values, string>>;
  createdIncident: DamageIncident | null;
}

type WizardAction =
  | { type: 'PATCH_STEP1';    payload: Partial<Step1Values> }
  | { type: 'PATCH_STEP2';    payload: Partial<Step2Values> }
  | { type: 'SET_ERRORS1';    payload: Partial<Record<keyof Step1Values, string>> }
  | { type: 'SET_ERRORS2';    payload: Partial<Record<keyof Step2Values, string>> }
  | { type: 'SET_INCIDENT';   payload: DamageIncident }
  | { type: 'RESET' }
  | { type: 'RESET_WITH';     payload: WizardState };

const INITIAL_STATE: WizardState = {
  step1:           {},
  step2:           { damageType: 'other', severity: 'minor' },
  errors1:         {},
  errors2:         {},
  createdIncident: null,
};

function reducer(state: WizardState, action: WizardAction): WizardState {
  switch (action.type) {
    case 'PATCH_STEP1':  return { ...state, step1: { ...state.step1, ...action.payload }, errors1: {} };
    case 'PATCH_STEP2':  return { ...state, step2: { ...state.step2, ...action.payload }, errors2: {} };
    case 'SET_ERRORS1':  return { ...state, errors1: action.payload };
    case 'SET_ERRORS2':  return { ...state, errors2: action.payload };
    case 'SET_INCIDENT':  return { ...state, createdIncident: action.payload };
    case 'RESET':         return INITIAL_STATE;
    case 'RESET_WITH':    return action.payload;
    default:              return state;
  }
}

// ---------------------------------------------------------------------------
// Resume helpers
// ---------------------------------------------------------------------------

function getInitialStep(inc: DamageIncident | undefined): number {
  if (!inc?.workflowStep) return 0;
  // Device Exchange is the last step: index 2 when repair is skipped entirely
  // (no repair-detail step), index 3 when there's a Create Invoice step before it
  // — intentional damage, or a lost device (Missing Device + Total Loss).
  const deviceExchangeStep = goesStraightToInvoice(inc) ? 3 : 2;
  switch (inc.workflowStep) {
    case 'DAMAGE_REPORTED':  return 1;
    case 'PENDING_REPAIR':
    case 'IN_REPAIR':
    case 'REPAIR_COMPLETE':
    case 'INVOICED':
    case 'DEVICE_EXCHANGE':  return deviceExchangeStep;
    default:                 return 0;
  }
}

function buildInitialState(inc: DamageIncident | undefined): WizardState {
  if (!inc) return INITIAL_STATE;
  return {
    ...INITIAL_STATE,
    step2: {
      damageType:   (inc.damageType  as Step2Values['damageType'])  ?? 'other',
      severity:     (inc.severity    as Step2Values['severity'])    ?? 'minor',
      intent:       (inc.intent      as Step2Values['intent'])      ?? undefined,
      description:  inc.description  ?? undefined,
    },
    createdIncident: inc,
  };
}

// ---------------------------------------------------------------------------
// Step labels
// ---------------------------------------------------------------------------

function getStepLabels(invoiceFlow: boolean): string[] {
  return invoiceFlow
    ? ['Link & Date', 'Damage Details', 'Create Invoice', 'Device Exchange']
    : ['Link & Date', 'Damage Details', 'Device Exchange'];
}

// ---------------------------------------------------------------------------
// Companion Quick Fix work order
// ---------------------------------------------------------------------------

// Every incident damage type is a hardware problem, so the category is fixed.
// It is matched by name: renaming this row in reference data silently stops the
// work order from being filed (the incident itself is never affected).
const QUICK_FIX_CATEGORY_NAME  = 'Hardware Issue';
// Closing note per flow: the repair path ends in a device exchange, the invoice
// path (intentional damage or a lost device) in an invoice.
const QUICK_FIX_NOTES_REPAIR   = 'laptop exchanged';
const QUICK_FIX_NOTES_INVOICE  = 'Invoice Created';

// The Quick Fix endpoint requires an issue description of at least 10 characters.
function buildQuickFixIssue(inc: DamageIncident): string {
  const typeLabel     = DAMAGE_TYPES.find((t) => t.value === inc.damageType)?.label ?? inc.damageType;
  const severityLabel = SEVERITIES.find((s) => s.value === inc.severity)?.label ?? inc.severity;
  const head = `Damage incident ${inc.incidentNumber ?? inc.id.slice(0, 8)}: ${typeLabel} (${severityLabel})`;
  return inc.description ? `${head} - ${inc.description}`.slice(0, 5000) : head;
}

// ---------------------------------------------------------------------------
// Props
// ---------------------------------------------------------------------------

export interface IncidentWizardProps {
  open:              boolean;
  onClose:           () => void;
  onCreated?:        (incident: DamageIncident) => void;
  initialIncident?:  DamageIncident;
  prefill?:          { equipmentId?: string; userId?: string; assignmentId?: string; damageDate?: string };
  /** When true, renders as a full page instead of a Dialog */
  fullPage?:         boolean;
}

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

export default function IncidentWizard({ open, onClose, onCreated, initialIncident, prefill, fullPage }: IncidentWizardProps) {
  const queryClient      = useQueryClient();
  const isMobile         = useIsMobile();
  const [activeStep, setActiveStep] = useState(0);
  const [apiError,   setApiError]   = useState<string | null>(null);
  const [invoiceOpen,            setInvoiceOpen]            = useState(false);
  const [adminNotified,          setAdminNotified]          = useState(false);
  const [consultationVerified,   setConsultationVerified]   = useState(false);

  const [state, dispatch] = useReducer(reducer, INITIAL_STATE);

  // Best-effort rollback of an incident created in THIS session that never
  // reached Device Exchange completion. Resumed incidents (initialIncident)
  // are never abandoned.
  const finishedIncidentIdRef = useRef<string | null>(null);
  const abandonRef = useRef<() => void>(() => {});
  abandonRef.current = () => {
    const created = state.createdIncident;
    const isFreshThisSession = !!created && created.id !== initialIncident?.id;
    const finished = !!created && finishedIncidentIdRef.current === created.id;
    if (created && isFreshThisSession && !finished) {
      damageIncidentService.abandon(created.id).catch(() => {});
    }
  };
  // Safety net for unmounting without handleClose (e.g. browser back).
  useEffect(() => () => abandonRef.current(), []);

  // ----- Incident summary for threshold check (3+ incidents) -----
  // Runs whenever a user is linked to the incident (device may or may not also be linked).
  const { data: incidentSummary } = useQuery({
    queryKey: ['user-incident-summary', state.step1.userId],
    queryFn:  () => userService.getUserIncidentSummary(state.step1.userId!),
    enabled:  !!state.step1.userId,
    staleTime: 30_000,
  });

  // ----- Companion Quick Fix work order (filed just before the device exchange) -----
  // Same query key as QuickFixDialog so both share one cache entry. The wizard also
  // renders full-page, where `open` is not the only signal.
  // No automatic retry: filing is not repeatable, and a retry after a lost response
  // would create a second work order (a permanent failure would also delay every exchange).
  const quickFix = useQuickFix({ retry: false });
  const { data: quickFixCategories } = useQuery({
    queryKey: ['work-order-categories', 'TECHNOLOGY', 'quick-fix', { quickFix: true }],
    queryFn: () =>
      workOrderCategoryService.getAll({
        module:    'TECHNOLOGY',
        isActive:  true,
        quickFix:  true,
        limit:     500,
        sortBy:    'sortOrder',
        sortOrder: 'asc',
      }),
    enabled:   open || !!fullPage,
    staleTime: 5 * 60 * 1000,
  });
  const quickFixCategoryId = quickFixCategories?.items.find((c) => c.name === QUICK_FIX_CATEGORY_NAME)?.id;
  // One attempt per incident, so retrying a failed exchange never files a second one.
  const quickFixAttemptedRef = useRef<string | null>(null);

  // Must run before the exchange: the server re-checks that the device is still checked
  // out to the person, and the exchange checks it in. It also must not run earlier, because
  // an incident abandoned before the exchange is deleted and would leave its work order behind.
  // Best-effort: no linked user or device, an unresolved category, or a tech below the
  // required permission level just means no work order — never a failed exchange.
  const fileQuickFix = async (inc: DamageIncident, notes: string) => {
    const userId = state.step1.userId;
    if (inc.id === initialIncident?.id) return; // resumed incident: never file a second one
    if (!inc.equipmentId || !userId || !quickFixCategoryId) return;
    if (quickFixAttemptedRef.current === inc.id) return;
    quickFixAttemptedRef.current = inc.id;
    try {
      await quickFix.mutateAsync({
        reportedByUserId: userId,
        equipmentId:      inc.equipmentId,
        chargerId:        null,
        categoryId:       quickFixCategoryId,
        issue:            buildQuickFixIssue(inc),
        notes,
      });
    } catch (err) {
      console.warn('Quick Fix work order was not filed for the incident:', err);
    }
  };

  // ----- Reinitialize whenever the dialog opens (or on mount for full-page mode) -----
  useEffect(() => {
    if (!open && !fullPage) return;
    const base = buildInitialState(initialIncident);
    if (!initialIncident && prefill) {
      base.step1 = {
        ...base.step1,
        equipmentId:  prefill.equipmentId,
        userId:       prefill.userId,
        assignmentId: prefill.assignmentId,
        damageDate:   prefill.damageDate,
      };
    }
    finishedIncidentIdRef.current = null;
    dispatch({ type: 'RESET_WITH', payload: base });
    setActiveStep(getInitialStep(initialIncident));
    setApiError(null);
    setInvoiceOpen(false);
    setAdminNotified(false);
    setConsultationVerified(false);
  }, [open, initialIncident]); // eslint-disable-line react-hooks/exhaustive-deps
  // ----- Reset on close -----
  const handleClose = useCallback(() => {
    abandonRef.current();
    dispatch({ type: 'RESET' });
    setActiveStep(0);
    setApiError(null);
    setInvoiceOpen(false);
    setAdminNotified(false);
    setConsultationVerified(false);
    onClose();
  }, [onClose]);

  // ----- Submit (accidental): create incident + repair ticket in one shot on final submit -----
  const accidentalSubmitMutation = useMutation({
    mutationFn: async () => {
      const s1 = state.step1 as Step1Values;
      const s2 = state.step2 as Step2Values;

      // Resume path: incident already exists — skip creation
      const inc = state.createdIncident ?? await damageIncidentService.create({
        equipmentId:            s1.equipmentId || undefined,
        userId:                 s1.userId      || undefined,
        assignmentId:           s1.assignmentId,
        // Append a local time-of-day (no timezone designator) rather than converting the
        // bare date string directly — a date-only ISO string parses as UTC midnight, which
        // rolls back to the previous local day in any timezone behind UTC. Noon keeps the
        // instant safely away from either day boundary. Mirrors FieldTripRequestPage.tsx.
        damageDate:             s1.damageDate ? new Date(s1.damageDate + 'T12:00:00').toISOString() : undefined,
        damageType:             s2.damageType,
        severity:               s2.severity,
        description:            s2.description,
        estimatedCost:          s2.estimatedCost ? parseFloat(s2.estimatedCost) : undefined,
        intent:                 s2.intent,
        autoCreateRepairTicket: false,
        autoCreateInvoice:      false,
      });

      // The repair ticket is created later, inside the backend's deviceExchange
      // transaction (Device Exchange step), and only once the exchange actually
      // completes — not here. An abandoned wizard now leaves the incident at
      // DAMAGE_REPORTED (already set by create() above, since intent is present)
      // with no ticket, instead of stranding a live one.
      return inc;
    },
    onSuccess: (incident) => {
      dispatch({ type: 'SET_INCIDENT', payload: incident });
      queryClient.invalidateQueries({ queryKey: ['damage-incidents'] });
      // Don't call onCreated here — the incident record exists but the wizard
      // isn't finished yet (Device Exchange is next). onCreated fires once,
      // from WizardStep4DeviceExchange's onFinish, when the flow truly ends.
      setActiveStep(2);
    },
    onError: () => setApiError('Failed to submit incident. Please try again.'),
  });

  // ----- Persist Damage Details edits when resuming an existing incident -----
  // (accidentalSubmitMutation only creates; resuming must not re-create/re-submit.)
  const updateIncidentMutation = useMutation({
    mutationFn: () => {
      const s2 = state.step2 as Step2Values;
      return damageIncidentService.update(initialIncident!.id, {
        damageType:    s2.damageType,
        severity:      s2.severity,
        description:   s2.description,
        estimatedCost: s2.estimatedCost ? parseFloat(s2.estimatedCost) : undefined,
      });
    },
    onSuccess: (incident) => {
      dispatch({ type: 'SET_INCIDENT', payload: incident });
      queryClient.invalidateQueries({ queryKey: ['damage-incidents'] });
      setActiveStep(2);
    },
    onError: () => setApiError('Failed to save changes. Please try again.'),
  });

  // ----- Submit (intentional): create incident then open invoice dialog -----
  const intentionalSubmitMutation = useMutation({
    mutationFn: async () => {
      if (state.createdIncident) return state.createdIncident;
      const s1 = state.step1 as Step1Values;
      const s2 = state.step2 as Step2Values;
      return damageIncidentService.create({
        equipmentId:            s1.equipmentId || undefined,
        userId:                 s1.userId      || undefined,
        assignmentId:           s1.assignmentId,
        // Append a local time-of-day (no timezone designator) rather than converting the
        // bare date string directly — a date-only ISO string parses as UTC midnight, which
        // rolls back to the previous local day in any timezone behind UTC. Noon keeps the
        // instant safely away from either day boundary. Mirrors FieldTripRequestPage.tsx.
        damageDate:             s1.damageDate ? new Date(s1.damageDate + 'T12:00:00').toISOString() : undefined,
        damageType:             s2.damageType,
        severity:               s2.severity,
        description:            s2.description,
        estimatedCost:          s2.estimatedCost ? parseFloat(s2.estimatedCost) : undefined,
        intent:                 s2.intent,
        autoCreateRepairTicket: false,
        autoCreateInvoice:      false,
      });
    },
    onSuccess: (incident) => {
      dispatch({ type: 'SET_INCIDENT', payload: incident });
      queryClient.invalidateQueries({ queryKey: ['damage-incidents'] });
      setInvoiceOpen(true);
      setApiError(null);
    },
    onError: () => setApiError('Failed to create incident. Please try again.'),
  });

  // ----- Update workflow step to INVOICED (after invoice created) -----
  const workflowMutation = useMutation({
    mutationFn: (incidentId: string) =>
      damageIncidentService.updateWorkflowStep(incidentId, { workflowStep: 'INVOICED' }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['damage-incidents'] });
      setActiveStep(3);
      setApiError(null);
    },
    onError: () => setApiError('Incident status could not be updated, but invoice was created.'),
  });

  // ----- Notify building admin (3+ incident threshold) -----
  const notifyAdminMutation = useMutation({
    mutationFn: () => damageIncidentService.notifyBuildingAdmin({ userId: state.step1.userId! }),
    onSuccess:  () => { setAdminNotified(true); },
    onError:    () => setApiError('Failed to notify building admin. Please try again.'),
  });

  // ---------------------------------------------------------------------------
  // Navigation handlers
  // ---------------------------------------------------------------------------

  const handleNextStep0 = useCallback(() => {
    const result = Step1Schema.safeParse(state.step1);
    if (!result.success) {
      const errs: Partial<Record<keyof Step1Values, string>> = {};
      result.error.issues.forEach((e) => {
        const key = e.path[0] as keyof Step1Values;
        if (key) errs[key] = e.message;
      });
      dispatch({ type: 'SET_ERRORS1', payload: errs });
      return;
    }
    setActiveStep(1);
  }, [state.step1]);

  const handleNextStep1 = useCallback(() => {
    const result = Step2Schema.safeParse(state.step2);
    if (!result.success) {
      const errs: Partial<Record<keyof Step2Values, string>> = {};
      result.error.issues.forEach((e) => {
        const key = e.path[0] as keyof Step2Values;
        if (key) errs[key] = e.message;
      });
      dispatch({ type: 'SET_ERRORS2', payload: errs });
      return;
    }
    if (initialIncident) {
      dispatch({ type: 'SET_INCIDENT', payload: initialIncident });
    }
    if (state.step2.intent === 'intentional') {
      setActiveStep(2);
    } else if (initialIncident) {
      // Resuming an incident that already exists — skip straight ahead
      // instead of re-running the submit mutation (which would re-create
      // side effects), but persist any edits made to Damage Details first.
      updateIncidentMutation.mutate();
    } else if (goesStraightToInvoice(state.step2)) {
      // Accidental but a lost device (Missing Device + Total Loss) — no
      // incident exists yet; the Create Invoice step's own button creates it
      // via intentionalSubmitMutation when clicked, same as the intentional path.
      setActiveStep(2);
    } else {
      accidentalSubmitMutation.mutate();
    }
  }, [state.step2, initialIncident, accidentalSubmitMutation, updateIncidentMutation]);

  const handleInvoiceCreated = useCallback(
    (_invoiceId: string) => {
      setInvoiceOpen(false);
      const inc = state.createdIncident;
      if (inc) {
        workflowMutation.mutate(inc.id);
      } else {
        setActiveStep(3);
      }
    },
    [state.createdIncident, workflowMutation],
  );

  // ---------------------------------------------------------------------------
  // Derived
  // ---------------------------------------------------------------------------

  const invoiceFlow   = goesStraightToInvoice(state.step2);
  const stepLabels    = getStepLabels(invoiceFlow);
  const incident      = state.createdIncident;

  const isBusy =
    accidentalSubmitMutation.isPending ||
    updateIncidentMutation.isPending ||
    intentionalSubmitMutation.isPending ||
    workflowMutation.isPending;

  // The 3-incident consultation gate flags a pattern of user-caused incidents, so it
  // doesn't apply to Not User-Caused ones (e.g. a hardware failure).
  const isNotUserCaused = state.step2.intent === 'not_user_caused';

  const requiresAdminNotify = !isNotUserCaused && (incidentSummary?.totalCount ?? 0) >= 3 && (!adminNotified || !consultationVerified);

  const thresholdWarning = !isNotUserCaused && incidentSummary && incidentSummary.totalCount >= 3 ? (
    <Alert severity="error" sx={{ mb: 3 }}>
      <AlertTitle>Consultation Required</AlertTitle>
      This user has <strong>{incidentSummary.totalCount} recorded incidents</strong>.{' '}
      A consultation with the building admin is required before issuing another device.
      Complete both steps below before proceeding.
      <Box sx={{ mt: 1 }}>
        {incidentSummary.recentIncidents.slice(0, 3).map((inc) => (
          <Typography key={inc.id} variant="caption" display="block">
            👤 {new Date(inc.reportedAt).toLocaleDateString()} — {String(inc.damageType).replace(/_/g, ' ')} ({inc.severity})
          </Typography>
        ))}
      </Box>
      <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 0.5, fontStyle: 'italic' }}>
        Only user incidents (👤) count toward this threshold — device incidents (💻) are excluded.
      </Typography>
      <Box sx={{ mt: 2, display: 'flex', gap: 1, flexWrap: 'wrap', alignItems: 'center' }}>
        {/* Step 1: Notify admin */}
        {!adminNotified ? (
          <Button
            variant="outlined"
            color="error"
            size="small"
            onClick={() => notifyAdminMutation.mutate()}
            disabled={notifyAdminMutation.isPending}
            startIcon={notifyAdminMutation.isPending ? <CircularProgress size={14} /> : undefined}
          >
            {notifyAdminMutation.isPending ? 'Sending...' : 'Step 1: Notify Building Admin'}
          </Button>
        ) : (
          <Chip label="Step 1: Admin Notified ✓" color="success" size="small" />
        )}
        {/* Step 2: Verify consultation — only shown after admin has been notified */}
        {adminNotified && !consultationVerified && (
          <Button
            variant="contained"
            color="warning"
            size="small"
            onClick={() => setConsultationVerified(true)}
          >
            Step 2: Verify Consultation Has Taken Place
          </Button>
        )}
        {consultationVerified && (
          <Chip label="Step 2: Consultation Verified ✓" color="success" size="small" />
        )}
      </Box>
    </Alert>
  ) : null;

  // ---------------------------------------------------------------------------
  // Render helpers
  // ---------------------------------------------------------------------------

  function renderStepContent() {
    switch (activeStep) {
      case 0:
        return (
          <WizardStep1LinkAndDate
            values={state.step1 as Step1Values}
            onChange={(patch) => dispatch({ type: 'PATCH_STEP1', payload: patch })}
            errors={state.errors1}
          />
        );

      case 1:
        return (
          <>
            <WizardStep2DamageDetails
              values={state.step2 as Step2Values}
              onChange={(patch) => dispatch({ type: 'PATCH_STEP2', payload: patch })}
              errors={state.errors2}
            />
            {!invoiceFlow && thresholdWarning}
          </>
        );

      case 2: {
        if (invoiceFlow) {
          const hasInvoice =
            (incident?.invoices?.length ?? 0) > 0 ||
            (incident?._count?.invoices ?? 0) > 0;

          return (
            <Box sx={{ display: 'flex', flexDirection: 'column', gap: 2, mt: 1 }}>
              {thresholdWarning}
              {hasInvoice ? (
                <Alert severity="success">
                  An invoice has already been created for this incident.{' '}
                  Proceed to the Device Exchange step.
                  <Box sx={{ mt: 1 }}>
                    <Button size="small" variant="outlined" onClick={() => setActiveStep(3)}>
                      Continue to Device Exchange →
                    </Button>
                  </Box>
                </Alert>
              ) : (
                <>
                  <Alert severity="info">
                    {state.step2.intent === 'intentional' ? 'Intentional damage' : 'A lost device'} skips repair. Submitting will create the incident record and open the invoice form.
                  </Alert>
                  <Button
                    variant="contained"
                    color="primary"
                    onClick={() => incident ? setInvoiceOpen(true) : intentionalSubmitMutation.mutate()}
                    disabled={isBusy || requiresAdminNotify}
                    startIcon={intentionalSubmitMutation.isPending ? <CircularProgress size={16} /> : undefined}
                    sx={{ alignSelf: 'flex-start' }}
                  >
                    {intentionalSubmitMutation.isPending
                      ? 'Creating...'
                      : incident
                      ? 'Create Invoice'
                      : 'Submit & Create Invoice'}
                  </Button>
                </>
              )}
            </Box>
          );
        }

        // Accidental flow: Device Exchange is the final step.
        if (!incident) return null;
        return (
          <WizardStep4DeviceExchange
            step1={state.step1}
            createdIncident={incident}
            onBack={() => setActiveStep(1)}
            onBeforeExchange={() => fileQuickFix(incident, QUICK_FIX_NOTES_REPAIR)}
            onFinish={(inc) => { finishedIncidentIdRef.current = inc.id; onCreated?.(inc); handleClose(); }}
          />
        );
      }

      case 3:
        // Intentional flow only: Device Exchange after Create Invoice.
        if (!incident) return null;
        return (
          <WizardStep4DeviceExchange
            step1={state.step1}
            createdIncident={incident}
            onBack={() => setActiveStep(2)}
            onBeforeExchange={() => fileQuickFix(incident, QUICK_FIX_NOTES_INVOICE)}
            onFinish={(inc) => { finishedIncidentIdRef.current = inc.id; onCreated?.(inc); handleClose(); }}
          />
        );

      default:
        return null;
    }
  }

  function renderActions() {
    const deviceExchangeStep = invoiceFlow ? 3 : 2;
    if (activeStep === deviceExchangeStep) {
      // WizardStep4DeviceExchange renders its own Back and Complete Exchange buttons
      return null;
    }

    if (activeStep === 2 && invoiceFlow) {
      // Invoice creation is handled via separate dialog button above
      return (
        <Button variant="outlined" onClick={() => setActiveStep(1)} disabled={isBusy}>
          Back
        </Button>
      );
    }

    if (activeStep === 1) {
      return (
        <>
          <Button variant="outlined" onClick={() => setActiveStep(0)} disabled={isBusy}>
            Back
          </Button>
          <Button
            variant="contained"
            onClick={handleNextStep1}
            disabled={isBusy || (!invoiceFlow && requiresAdminNotify)}
            startIcon={isBusy ? <CircularProgress size={16} /> : undefined}
          >
            {isBusy
              ? (invoiceFlow ? 'Creating...' : 'Submitting...')
              : (invoiceFlow ? 'Next' : 'Submit')}
          </Button>
        </>
      );
    }

    // Step 0
    return (
      <Button variant="contained" onClick={handleNextStep0}>
        Next
      </Button>
    );
  }

  // ---------------------------------------------------------------------------
  // Shared inner content
  // ---------------------------------------------------------------------------

  function renderInnerContent() {
    return (
      <>
        <Stepper activeStep={activeStep} orientation={isMobile ? 'vertical' : 'horizontal'} sx={{ mb: 3 }}>
          {stepLabels.map((label) => (
            <Step key={label}>
              <StepLabel>{label}</StepLabel>
            </Step>
          ))}
        </Stepper>

        {apiError && (
          <Alert severity="error" sx={{ mb: 2 }} onClose={() => setApiError(null)}>
            {apiError}
          </Alert>
        )}

        {renderStepContent()}

        <Box sx={{ display: 'flex', justifyContent: 'flex-end', gap: 1.5, mt: 3 }}>
          {renderActions()}
        </Box>
      </>
    );
  }

  // ---------------------------------------------------------------------------
  // Render
  // ---------------------------------------------------------------------------

  const invoiceSubDialog = incident && (
    <CreateInvoiceDialog
      open={invoiceOpen}
      onClose={() => setInvoiceOpen(false)}
      onCreated={() => {}}
      onCreatedWithId={handleInvoiceCreated}
      prefillIncidentId={incident.id}
    />
  );

  if (fullPage) {
    return (
      <>
        <Box sx={{ p: { xs: 2, sm: 3 }, maxWidth: 760, mx: 'auto' }}>
          <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', mb: 3 }}>
            <Typography variant="h5" fontWeight={700}>New Incident</Typography>
            <Button variant="outlined" startIcon={<ArrowBackIcon />} onClick={handleClose}>
              Cancel
            </Button>
          </Box>
          <Paper sx={{ p: { xs: 2, sm: 3 } }}>
            {renderInnerContent()}
          </Paper>
        </Box>
        {invoiceSubDialog}
      </>
    );
  }

  return (
    <>
      <Dialog open={open} onClose={handleClose} maxWidth="sm" fullWidth>
        <DialogTitle
          sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', pb: 1 }}
        >
          <Typography variant="h6" fontWeight={600} component="span">New Incident</Typography>
          <IconButton onClick={handleClose} size="small">
            <CloseIcon />
          </IconButton>
        </DialogTitle>

        <Divider />

        <DialogContent sx={{ pt: 2 }}>
          {renderInnerContent()}
        </DialogContent>
      </Dialog>
      {invoiceSubDialog}
    </>
  );
}
