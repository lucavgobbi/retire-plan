import { THEME_PREFERENCES, parseThemePreference, useThemePreference, type ThemePreference } from "../theme";
import { FormSection } from "./FormSection";
import "./themeSetting.css";

const LABELS: Record<ThemePreference, string> = {
  system: "System",
  light: "Light",
  dark: "Dark",
};

/** Colour theme picker. Saved on this device only; not part of the plan or its exports. */
export function ThemeSetting() {
  const [preference, setPreference] = useThemePreference();
  return (
    <FormSection
      title="Appearance"
      description="Choose a light or dark theme. System follows your device. Saved on this device only."
      className="theme-setting"
    >
      <div role="radiogroup" aria-label="Theme" className="theme-options">
        {THEME_PREFERENCES.map((option) => (
          <label key={option} className="theme-option">
            <input
              type="radio"
              name="theme"
              value={option}
              checked={preference === option}
              onChange={(event) => setPreference(parseThemePreference(event.currentTarget.value))}
            />
            {LABELS[option]}
          </label>
        ))}
      </div>
    </FormSection>
  );
}
