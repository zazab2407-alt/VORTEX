import { useRef, type ClipboardEvent, type KeyboardEvent } from 'react';
import { applyOtpInput, digitsOnly, OTP_LENGTH } from '../utils/registrationOtp';

interface Props {
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
  invalid?: boolean;
  /** Describes the problem for screen readers (the visible message is shown by the page). */
  describedBy?: string;
  autoFocus?: boolean;
}

/**
 * Six boxes for a one-time code. The value is ONE string of digits, so the boxes cannot disagree with each other.
 * Works with: typing, Backspace/Delete, the arrow keys, Home/End, pasting all six digits (or part of them), and SMS autofill
 * (`autoComplete="one-time-code"` on the first box, which receives the whole code at once). Mobile keyboards get the number pad.
 */
export default function OtpInput({ value, onChange, disabled, invalid, describedBy, autoFocus }: Props) {
  const refs = useRef<(HTMLInputElement | null)[]>([]);
  const focus = (i: number) => { const el = refs.current[Math.max(0, Math.min(OTP_LENGTH - 1, i))]; el?.focus(); el?.select(); };

  const change = (i: number, raw: string) => {
    const next = applyOtpInput(value, i, raw);
    onChange(next);
    // Move on after a digit went in; go to the end of a pasted code
    const typed = digitsOnly(raw).length;
    if (typed >= 3) focus(next.length >= OTP_LENGTH ? OTP_LENGTH - 1 : next.length); // pasted or auto-filled: go to the end of what is there
    else if (typed > 0) focus(Math.min(i + 1, next.length)); // never past the first empty box
  };

  const keyDown = (i: number, e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Backspace' && !value[i] && i > 0) { e.preventDefault(); onChange(value.slice(0, i - 1) + value.slice(i)); focus(i - 1); }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); focus(i - 1); }
    else if (e.key === 'ArrowRight') { e.preventDefault(); focus(i + 1); }
    else if (e.key === 'Home') { e.preventDefault(); focus(0); }
    else if (e.key === 'End') { e.preventDefault(); focus(OTP_LENGTH - 1); }
  };

  const paste = (e: ClipboardEvent<HTMLInputElement>) => {
    const digits = digitsOnly(e.clipboardData.getData('text'));
    e.preventDefault();
    if (!digits) return;
    onChange(digits);
    focus(digits.length >= OTP_LENGTH ? OTP_LENGTH - 1 : digits.length);
  };

  return (
    <div role="group" aria-label={`${OTP_LENGTH}-digit verification code`} className="flex justify-between gap-2">
      {Array.from({ length: OTP_LENGTH }, (_, i) => (
        <input
          key={i}
          ref={(el) => { refs.current[i] = el; }}
          value={value[i] ?? ''}
          onChange={(e) => change(i, e.target.value)}
          onKeyDown={(e) => keyDown(i, e)}
          onPaste={paste}
          onFocus={(e) => e.target.select()}
          inputMode="numeric"
          pattern="[0-9]*"
          autoComplete={i === 0 ? 'one-time-code' : 'off'}
          autoFocus={autoFocus && i === 0}
          maxLength={OTP_LENGTH}
          disabled={disabled}
          aria-label={`Digit ${i + 1} of ${OTP_LENGTH}`}
          aria-invalid={invalid || undefined}
          aria-describedby={describedBy}
          className={`h-14 w-full min-w-0 max-w-14 border-2 bg-white text-center font-display text-3xl font-extrabold tabular-nums outline-none transition-colors focus:border-brand disabled:bg-neutral-100 ${invalid ? 'border-red-500' : 'border-neutral-900'}`}
        />
      ))}
    </div>
  );
}
