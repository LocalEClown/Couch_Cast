import { useEffect, useRef, useState } from 'react';
import type { ChangeEvent } from 'react';

interface MenuRangeSliderProps {
  id: string;
  testId?: string;
  min: number;
  max: number;
  step: number;
  value: number;
  autoFocus?: boolean;
  onChange: (value: number) => void;
  className?: string;
}

/**
 * 10-foot menu range slider that stays inactive for D-pad Left/Right navigation until selected
 * (Enter / Space / A), then adjusts with Left/Right until pressed again (or Back) to confirm & unselect.
 * Mouse / pointer dragging still works directly at any time.
 */
export function MenuRangeSlider({
  id,
  testId,
  min,
  max,
  step,
  value,
  autoFocus,
  onChange,
  className = 'w-full',
}: MenuRangeSliderProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [isEditing, setIsEditing] = useState(false);
  const [isFocused, setIsFocused] = useState(false);

  useEffect(() => {
    const el = inputRef.current;
    if (!el) return undefined;

    const handleEditingChange = (event: Event) => {
      const custom = event as CustomEvent<{ editing?: boolean }>;
      setIsEditing(Boolean(custom.detail?.editing));
    };

    el.addEventListener('couchcast:range-editing-change', handleEditingChange);
    return () => {
      el.removeEventListener('couchcast:range-editing-change', handleEditingChange);
    };
  }, []);

  const handleChange = (e: ChangeEvent<HTMLInputElement>) => {
    onChange(Number(e.target.value));
  };

  return (
    <div className={`space-y-1.5 ${className}`}>
      <input
        ref={inputRef}
        id={id}
        data-testid={testId}
        data-tv-autofocus={autoFocus ? 'true' : undefined}
        data-tv-range-toggle="true"
        data-tv-range-editing={isEditing ? 'true' : 'false'}
        aria-roledescription="select-to-adjust slider"
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={handleChange}
        onFocus={() => setIsFocused(true)}
        onBlur={() => {
          setIsFocused(false);
          if (isEditing) {
            setIsEditing(false);
            if (inputRef.current) {
              inputRef.current.dataset.tvRangeEditing = 'false';
            }
          }
        }}
        className={`tv-focusable w-full rounded-md transition-all ${
          isEditing ? 'accent-emerald-400' : 'accent-[#7C5CFF]'
        }`}
      />
      {(isFocused || isEditing) && (
        <div
          data-testid={testId ? `${testId}-hint` : `${id}-hint`}
          className={`flex items-center justify-between text-[11px] font-medium ${
            isEditing ? 'text-emerald-300' : 'text-slate-400'
          }`}
        >
          <span>
            {isEditing
              ? 'Active — use Left / Right to adjust, press A or Enter to set'
              : 'Press A or Enter to select slider'}
          </span>
          {isEditing && (
            <span className="font-mono uppercase tracking-wider text-[10px] text-emerald-300 shrink-0">
              Editing
            </span>
          )}
        </div>
      )}
    </div>
  );
}
