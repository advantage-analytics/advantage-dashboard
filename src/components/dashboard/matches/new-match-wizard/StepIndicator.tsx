"use client";

/**
 * StepIndicator — segmented progress bars only.
 *
 * One segment per step, spanning the full width of the content pane directly
 * under the app header. The active step's name is carried by the page title
 * below, so this measures the flow and says nothing else.
 */

interface StepIndicatorProps {
  currentStep: number;
  totalSteps: number;
}

export function StepIndicator({ currentStep, totalSteps }: StepIndicatorProps) {
  return (
    <div
      className="flex gap-[3px]"
      role="progressbar"
      aria-valuenow={currentStep + 1}
      aria-valuemin={1}
      aria-valuemax={totalSteps}
    >
      {Array.from({ length: totalSteps }, (_, index) => (
        <div
          key={index}
          className={`h-[2px] flex-1 transition-colors duration-[var(--duration-hover)] ${
            index <= currentStep ? "bg-[var(--blue)]" : "bg-[var(--ink-100)]"
          }`}
        />
      ))}
    </div>
  );
}
