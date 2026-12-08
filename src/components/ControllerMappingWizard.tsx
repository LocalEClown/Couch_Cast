import { useEffect, useState } from 'react';
import {
  CheckCircle2,
  ChevronLeft,
  Gamepad2,
  RotateCcw,
  SkipForward,
  Trash2,
  X,
} from 'lucide-react';
import {
  assignGamepadBinding,
  COMMON_GAMEPAD_BUTTON_OPTIONS,
  formatGamepadButtonLabel,
  GAMEPAD_BINDING_DESCRIPTORS,
  type GamepadBindingsConfig,
  type ResolvedGamepadMappingProfile,
} from '../utils/gamepadBindings';
import type { GamepadLiveInputSnapshot } from '../utils/gamepadInput';
import { ControllerLayoutDiagram } from './ControllerLayoutDiagram';

interface ControllerMappingWizardProps {
  isOpen: boolean;
  initialBindings: GamepadBindingsConfig;
  profile: ResolvedGamepadMappingProfile | null;
  connectedGamepad: string | null;
  liveInput: GamepadLiveInputSnapshot | null;
  lastCapturedEvent: { buttonIndex: number; seq: number } | null;
  onApplyBindings: (next: GamepadBindingsConfig) => void;
  onClose: () => void;
}

export function ControllerMappingWizard({
  isOpen,
  initialBindings,
  profile,
  connectedGamepad,
  liveInput,
  lastCapturedEvent,
  onApplyBindings,
  onClose,
}: ControllerMappingWizardProps) {
  const [stepIndex, setStepIndex] = useState(0);
  const [draftBindings, setDraftBindings] = useState<GamepadBindingsConfig>(initialBindings);
  const [mappedFeedback, setMappedFeedback] = useState<string | null>(null);
  const promptRef = useState<{ current: HTMLDivElement | null }>(() => ({ current: null }))[0];
  const skipBtnRef = useState<{ current: HTMLButtonElement | null }>(() => ({ current: null }))[0];

  useEffect(() => {
    if (isOpen) {
      setStepIndex(0);
      setDraftBindings(initialBindings);
      setMappedFeedback(null);
    }
  }, [isOpen, initialBindings]);

  const totalSteps = GAMEPAD_BINDING_DESCRIPTORS.length;
  const isComplete = stepIndex >= totalSteps;
  const currentStep = !isComplete ? GAMEPAD_BINDING_DESCRIPTORS[stepIndex] : null;

  const skipCurrentStep = () => {
    if (!currentStep) return;
    setMappedFeedback(`${currentStep.label}: Skipped (kept ${formatGamepadButtonLabel(draftBindings.buttons[currentStep.action])})`);
    const nextIdx = stepIndex + 1;
    setStepIndex(nextIdx);
    if (nextIdx >= totalSteps) {
      onApplyBindings(draftBindings);
    }
  };

  const commitStepButton = (buttonIndex: number | null) => {
    if (!currentStep) return;
    const nextDraft = assignGamepadBinding(draftBindings, currentStep.action, buttonIndex);
    setDraftBindings(nextDraft);
    setMappedFeedback(
      buttonIndex === null
        ? `${currentStep.label}: Unassigned`
        : `${currentStep.label} → ${formatGamepadButtonLabel(buttonIndex)}`
    );
    const nextIndex = stepIndex + 1;
    setStepIndex(nextIndex);
    if (nextIndex >= totalSteps) {
      onApplyBindings(nextDraft);
    }
  };

  // Advance automatically when a physical controller button press is captured
  // (unless focus is currently on a wizard control button such as Skip / Back / Clear)
  useEffect(() => {
    if (!isOpen || !lastCapturedEvent || isComplete || !currentStep) return;
    const activeEl = document.activeElement as HTMLElement | null;
    if (activeEl?.closest('[data-wizard-control="true"]')) {
      return;
    }
    commitStepButton(lastCapturedEvent.buttonIndex);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lastCapturedEvent?.seq]);

  useEffect(() => {
    if (!isOpen) return undefined;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
        return;
      }
      const activeEl = document.activeElement as HTMLElement | null;
      if (activeEl && activeEl === promptRef.current) {
        if (e.key === 'ArrowDown' && skipBtnRef.current) {
          e.preventDefault();
          e.stopPropagation();
          skipBtnRef.current.focus({ preventScroll: true });
        }
      } else if (
        activeEl &&
        (activeEl.dataset.testid === 'wizard-skip-btn' ||
          activeEl.dataset.testid === 'wizard-prev-btn' ||
          activeEl.dataset.testid === 'wizard-unbind-btn' ||
          activeEl.dataset.testid === 'wizard-save-btn')
      ) {
        if (e.key === 'ArrowUp' && promptRef.current) {
          e.preventDefault();
          e.stopPropagation();
          promptRef.current.focus({ preventScroll: true });
        }
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [isOpen, onClose, promptRef, skipBtnRef]);

  if (!isOpen) return null;

  const progressPct = Math.round((Math.min(stepIndex, totalSteps) / totalSteps) * 100);

  return (
    <div
      data-testid="controller-map-wizard-backdrop"
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4 sm:p-6 overflow-y-auto"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          onClose();
        }
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Map Controller Setup Wizard"
        data-testid="controller-map-wizard-modal"
        data-tv-scope="true"
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-4xl max-h-[calc(100vh-2.5rem)] flex flex-col rounded-2xl bg-[#111620] border border-white/15 shadow-[0_28px_72px_rgba(0,0,0,0.85)] overflow-hidden"
      >
        {/* Top Emulator Bar */}
        <div className="px-5 py-4 border-b border-white/10 bg-[#0D111A] flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <span className="w-9 h-9 rounded-lg bg-[#7C5CFF]/20 border border-[#7C5CFF]/45 text-[#C4B5FD] flex items-center justify-center shrink-0">
              <Gamepad2 className="w-5 h-5" aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h2 className="text-base font-semibold text-white">Map Controller</h2>
                <span
                  data-testid="wizard-step-badge"
                  className="font-mono tabular-nums text-[11px] font-semibold px-2 py-0.5 rounded bg-white/8 text-[#C4B5FD]"
                >
                  {isComplete ? 'Complete' : `Button ${stepIndex + 1} of ${totalSteps}`}
                </span>
              </div>
              <p className="text-xs text-slate-400 truncate mt-0.5">
                {connectedGamepad
                  ? `Connected: ${connectedGamepad} · D-Pad Down to highlight Skip`
                  : 'Press any physical controller button, or press D-Pad Down to highlight Skip'}
              </p>
            </div>
          </div>

          <button
            type="button"
            data-testid="wizard-close-btn"
            data-wizard-control="true"
            onClick={onClose}
            aria-label="Cancel controller mapping"
            className="tv-focusable p-2 rounded-lg text-slate-400 hover:text-white hover:bg-white/10 shrink-0"
          >
            <X className="w-4 h-4" aria-hidden="true" />
          </button>
        </div>

        {/* Progress Track */}
        <div className="h-1.5 w-full bg-white/8 shrink-0">
          <div
            className="h-full bg-gradient-to-r from-[#7C5CFF] to-emerald-400 transition-[width] duration-300"
            style={{ width: `${progressPct}%` }}
          />
        </div>

        {/* Main Emulator Content: Ordered Button List + Live Prompt & Diagram */}
        <div className="flex-1 min-h-0 overflow-y-auto tv-scroll grid grid-cols-1 lg:grid-cols-[272px_minmax(0,1fr)] divide-y lg:divide-y-0 lg:divide-x divide-white/10">
          {/* Sequential Action Queue */}
          <aside className="p-3 bg-[#0B0E14]/70 space-y-1 overflow-y-auto tv-scroll max-h-56 lg:max-h-none">
            {GAMEPAD_BINDING_DESCRIPTORS.map((desc, idx) => {
              const isCurrent = !isComplete && idx === stepIndex;
              const isDone = idx < stepIndex;
              const assigned = draftBindings.buttons[desc.action];
              return (
                <button
                  key={desc.action}
                  type="button"
                  data-testid={`wizard-queue-item-${desc.action}`}
                  data-wizard-control="true"
                  onClick={() => {
                    setStepIndex(idx);
                    promptRef.current?.focus({ preventScroll: true });
                  }}
                  className={`tv-focusable w-full px-2.5 py-1.5 rounded-lg text-left flex items-center justify-between gap-2 transition-colors ${
                    isCurrent
                      ? 'bg-[#7C5CFF]/25 border border-[#7C5CFF] text-white'
                      : isDone
                        ? 'bg-emerald-500/[0.08] border border-emerald-400/20 text-slate-200'
                        : 'border border-transparent text-slate-400 hover:bg-white/[0.04] hover:text-slate-200'
                  }`}
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <span
                      className={`font-mono tabular-nums text-[10px] w-4 text-center shrink-0 ${
                        isCurrent
                          ? 'text-[#C4B5FD] font-bold'
                          : isDone
                            ? 'text-emerald-400 font-bold'
                            : 'text-slate-500'
                      }`}
                    >
                      {isDone ? '✓' : idx + 1}
                    </span>
                    <span className="text-xs font-medium truncate">{desc.label}</span>
                  </div>
                  <span className="font-mono text-[10px] text-slate-300 shrink-0">
                    {formatGamepadButtonLabel(assigned)}
                  </span>
                </button>
              );
            })}
          </aside>

          {/* Active Step Prompt / Completion View */}
          <div className="p-4 space-y-3 overflow-y-auto tv-scroll">
            {!isComplete && currentStep ? (
              <>
                <div
                  ref={(el) => {
                    promptRef.current = el;
                  }}
                  tabIndex={0}
                  role="region"
                  aria-label={`Press button for ${currentStep.label}, or press D-Pad Down to select Skip`}
                  data-testid="wizard-active-prompt"
                  data-tv-autofocus="true"
                  className="tv-focusable rounded-xl border border-[#7C5CFF]/55 bg-gradient-to-br from-[#191E30] to-[#111520] px-4 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                >
                  <div className="space-y-0.5 min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="w-2 h-2 rounded-full bg-[#7C5CFF] animate-ping shrink-0" />
                      <span className="text-[11px] font-mono font-bold uppercase tracking-wider text-[#C4B5FD]">
                        Waiting for Button Press (D-Pad Down for Skip)
                      </span>
                    </div>
                    <h3 className="text-base font-semibold text-white">
                      Press button for: {currentStep.label}
                    </h3>
                    <p className="text-xs text-slate-300">{currentStep.description}</p>
                  </div>

                  <div className="shrink-0 text-left sm:text-right space-y-0.5">
                    <span className="block text-[10px] font-mono uppercase text-slate-400">
                      Current
                    </span>
                    <span className="inline-block font-mono text-xs font-semibold px-2.5 py-1 rounded-md bg-white/8 border border-white/12 text-white">
                      {formatGamepadButtonLabel(draftBindings.buttons[currentStep.action])}
                    </span>
                  </div>
                </div>

                {mappedFeedback && (
                  <p
                    data-testid="wizard-feedback-line"
                    className="text-xs font-mono text-emerald-300"
                  >
                    Last mapped: {mappedFeedback}
                  </p>
                )}

                <div className="max-w-[560px] mx-auto">
                  <ControllerLayoutDiagram
                    bindings={draftBindings}
                    profile={profile}
                    connectedGamepad={connectedGamepad}
                    liveInput={liveInput}
                    capturingAction={currentStep.action}
                    hoveredAction={currentStep.action}
                  />
                </div>

                {/* Clickable Button Pad for manual assignment / verification */}
                <div className="space-y-1.5 pb-1">
                  <span className="block text-[11px] font-mono uppercase tracking-wider text-slate-400">
                    Or click a controller button to assign &amp; advance:
                  </span>
                  <div className="flex flex-wrap gap-1.5">
                    {COMMON_GAMEPAD_BUTTON_OPTIONS.map((opt) => {
                      const isAssigned = draftBindings.buttons[currentStep.action] === opt.index;
                      return (
                        <button
                          key={opt.index}
                          type="button"
                          data-testid={`wizard-assign-btn-${opt.index}`}
                          data-wizard-control="true"
                          onClick={() => commitStepButton(opt.index)}
                          className={`tv-focusable px-2.5 py-1 rounded-lg border text-xs font-mono transition-colors ${
                            isAssigned
                              ? 'bg-[#7C5CFF] border-[#7C5CFF] text-white'
                              : 'bg-white/[0.05] hover:bg-white/12 border-white/10 text-slate-200'
                          }`}
                        >
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </>
            ) : (
              <div
                data-testid="wizard-complete-panel"
                className="py-6 space-y-4 text-center max-w-lg mx-auto"
              >
                <div className="w-12 h-12 rounded-full bg-emerald-500/20 border border-emerald-400/45 text-emerald-300 flex items-center justify-center mx-auto">
                  <CheckCircle2 className="w-6 h-6" aria-hidden="true" />
                </div>
                <div className="space-y-1">
                  <h3 className="text-xl font-semibold text-white">Controller Mapping Complete</h3>
                  <p className="text-xs text-slate-300">
                    All controller buttons and shortcuts have been configured and saved.
                  </p>
                </div>

                <div className="rounded-xl bg-[#0B0E14] border border-white/10 divide-y divide-white/8 text-left">
                  {GAMEPAD_BINDING_DESCRIPTORS.map((desc) => (
                    <div
                      key={desc.action}
                      className="px-4 py-2 flex items-center justify-between gap-3 text-xs"
                    >
                      <span className="text-slate-200">{desc.label}</span>
                      <span className="font-mono font-semibold text-[#C4B5FD]">
                        {formatGamepadButtonLabel(draftBindings.buttons[desc.action])}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Footer Wizard Controls */}
        <div className="px-5 py-3.5 border-t border-white/10 bg-[#0D111A] flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            {!isComplete ? (
              <>
                <button
                  type="button"
                  data-testid="wizard-prev-btn"
                  data-wizard-control="true"
                  disabled={stepIndex === 0}
                  onClick={() => setStepIndex((i) => Math.max(0, i - 1))}
                  className="tv-focusable inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/8 hover:bg-white/15 border border-white/10 text-xs font-medium text-slate-200 disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  <ChevronLeft className="w-3.5 h-3.5" aria-hidden="true" />
                  Back
                </button>
                <button
                  ref={(el) => {
                    skipBtnRef.current = el;
                  }}
                  type="button"
                  data-testid="wizard-skip-btn"
                  data-wizard-control="true"
                  onClick={skipCurrentStep}
                  className="tv-focusable inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/8 hover:bg-white/15 border border-white/10 text-xs font-medium text-slate-200"
                >
                  <SkipForward className="w-3.5 h-3.5" aria-hidden="true" />
                  Skip
                </button>
                <button
                  type="button"
                  data-testid="wizard-unbind-btn"
                  data-wizard-control="true"
                  onClick={() => commitStepButton(null)}
                  className="tv-focusable inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/8 hover:bg-white/15 border border-white/10 text-xs font-medium text-slate-300"
                >
                  <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                  Clear
                </button>
              </>
            ) : (
              <button
                type="button"
                data-testid="wizard-restart-btn"
                data-wizard-control="true"
                onClick={() => {
                  setStepIndex(0);
                  setMappedFeedback(null);
                }}
                className="tv-focusable inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/8 hover:bg-white/15 border border-white/10 text-xs font-medium text-slate-200"
              >
                <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                Remap Again
              </button>
            )}
          </div>

          <div className="flex items-center gap-2">
            {!isComplete && (
              <button
                type="button"
                data-testid="wizard-cancel-btn"
                data-wizard-control="true"
                onClick={onClose}
                className="tv-focusable px-3.5 py-1.5 rounded-lg bg-white/[0.05] hover:bg-white/12 text-xs font-medium text-slate-300"
              >
                Cancel
              </button>
            )}
            <button
              type="button"
              data-testid="wizard-save-btn"
              data-wizard-control="true"
              data-tv-autofocus={isComplete ? 'true' : undefined}
              onClick={() => {
                onApplyBindings(draftBindings);
                onClose();
              }}
              className="tv-focusable px-4 py-1.5 rounded-lg bg-[#7C5CFF] hover:bg-[#6B4AF0] text-xs font-semibold text-white"
            >
              {isComplete ? 'Done' : 'Save & Finish'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
