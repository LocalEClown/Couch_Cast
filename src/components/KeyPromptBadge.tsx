import type {
  GamepadBindableAction,
  GamepadBindingsConfig,
} from '../utils/gamepadBindings';
import { formatKeyPromptVisual } from '../utils/gamepadBindings';

interface KeyPromptBadgeProps {
  action: GamepadBindableAction;
  bindings?: GamepadBindingsConfig | null;
  size?: 'xs' | 'sm';
  className?: string;
  testId?: string;
}

export function KeyPromptBadge({
  action,
  bindings,
  size = 'xs',
  className = '',
  testId,
}: KeyPromptBadgeProps) {
  if (!bindings || bindings.showKeyPrompts === false) {
    return null;
  }

  const buttonIndex = bindings.buttons[action];
  const visual = formatKeyPromptVisual(
    buttonIndex,
    bindings.keyPromptStyle ?? 'xbox',
    bindings.keyPromptColored ?? true
  );
  if (!visual) {
    return null;
  }

  const isCircle = visual.shape === 'circle';
  const sizeClass =
    size === 'sm'
      ? isCircle
        ? 'w-5 h-5 text-[11px]'
        : 'h-5 px-1.5 text-[10px]'
      : isCircle
        ? 'w-4 h-4 text-[10px]'
        : 'h-4 px-1 text-[9px]';

  return (
    <span
      aria-hidden="true"
      data-testid={testId ?? `key-prompt-${action}`}
      data-prompt-style={bindings.keyPromptStyle ?? 'xbox'}
      data-prompt-colored={bindings.keyPromptColored !== false ? 'true' : 'false'}
      data-prompt-label={visual.label}
      className={`pointer-events-none inline-flex items-center justify-center font-mono font-bold leading-none border shadow-sm select-none shrink-0 ${
        isCircle ? 'rounded-full' : 'rounded'
      } ${sizeClass} ${visual.colorClass} ${className}`}
    >
      {visual.label}
    </span>
  );
}
