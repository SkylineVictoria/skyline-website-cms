import { baseFieldClass, isConditionMet, isFieldFilled, sectionHeading, sectionIcon, todayIso } from "./applicationFieldHelpers";
import type { AppField, FieldCondition } from "@/data/applicationForms";
import { PhoneInput, UsiInput, YearSelect } from "./applicationInputs";
import { fitsSegments } from "@/components/shared/application-form/segments";
import { SegmentedRadios } from "@/components/shared/application-form/SegmentedControl";
import { englishMinimumScores, formatEnglishScore } from "@/pages/agency/lib/admissionsRules";
import SearchableSelect from "@/components/ui/SearchableSelect";

export function ApplicationFieldControl({
  field,
  formId,
  value,
  locked,
  compact,
}: {
  field: AppField;
  formId: string;
  value?: string;
  /** Renders the field read-only (used for auto-filled agency/agent details). */
  locked?: boolean;
  /** The compact form: a radio group of up to three short options shows as a segmented control (same radio inputs). */
  compact?: boolean;
}) {
  const id = `${formId}-${field.name}`;

  if (field.type === "static") {
    return (
      <p className="rounded-md border border-background-200 bg-background-100 px-4 py-3 text-xs font-semibold uppercase leading-relaxed tracking-wide text-foreground-700">
        {field.description}
      </p>
    );
  }

  if (field.type === "radio" && compact && fitsSegments(field.options)) {
    return <SegmentedRadios name={field.name} label={field.label} options={field.options ?? []} required={field.required && !locked} disabled={locked} />;
  }

  if (field.type === "radio") {
    return (
      <div className="flex flex-wrap gap-x-6 gap-y-2 pt-1">
        {(field.options ?? []).map((option) => (
          <label key={option} className="flex cursor-pointer items-center gap-2 text-sm text-foreground-700">
            <input
              type="radio"
              name={field.name}
              value={option}
              required={field.required && !locked}
              disabled={locked}
              className="h-4 w-4 accent-primary-500"
            />
            {option}
          </label>
        ))}
      </div>
    );
  }

  if (field.type === "checkbox") {
    return (
      <div className="flex flex-wrap gap-x-6 gap-y-2 pt-1">
        {(field.options ?? []).map((option) => (
          <label key={option} className="flex cursor-pointer items-start gap-2 text-sm text-foreground-700">
            <input
              type="checkbox"
              name={`${field.name}[]`}
              value={option}
              disabled={locked}
              className="mt-0.5 h-4 w-4 accent-primary-500"
            />
            <span className="leading-snug">{option}</span>
          </label>
        ))}
      </div>
    );
  }

  if (field.type === "textarea") {
    return (
      <textarea
        id={id}
        name={field.name}
        rows={4}
        maxLength={500}
        required={field.required && !locked}
        readOnly={locked}
        placeholder={field.placeholder}
        defaultValue={value}
        className={`${baseFieldClass}${locked ? " bg-background-100 text-foreground-600" : ""}`}
      />
    );
  }

  if (field.format === "year") return <YearSelect id={id} name={field.name} value={value} locked={locked} required={field.required} />;
  if (field.format === "usi") return <UsiInput id={id} name={field.name} value={value} locked={locked} required={field.required} placeholder={field.placeholder} />;
  // rule-policy: technical phone-field PHONE-AU shared phone field: libphonenumber format and check only; whether the number is required is unchanged.
  if (field.format === "phone") return <PhoneInput id={id} name={field.name} kind={field.name === "mobile" ? "mobile" : "any"} value={value} locked={locked} required={field.required} placeholder={field.placeholder} />;

  if (field.type === "select") {
    return (
      <SearchableSelect
        id={id}
        name={field.name}
        required={field.required && !locked}
        disabled={locked}
        defaultValue={value ?? ""}
        className={`${baseFieldClass}${locked ? " bg-background-100 text-foreground-600" : ""}`}
      >
        <option value="" disabled>
          {field.placeholder ?? "Select"}
        </option>
        {(field.options ?? []).map((option) => (
          <option key={option} value={option}>
            {option}
          </option>
        ))}
      </SearchableSelect>
    );
  }

  if (field.type === "file") {
    return (
      <input
        id={id}
        name={field.name}
        type="file"
        accept=".jpg,.jpeg,.gif,.png,.pdf"
        multiple={field.multiple}
        disabled={locked}
        className="w-full cursor-pointer rounded-md border border-dashed border-background-300 bg-background-50 px-3.5 py-2.5 text-sm text-foreground-700 file:mr-3 file:cursor-pointer file:rounded-md file:border-0 file:bg-primary-100 file:px-3 file:py-1.5 file:text-xs file:font-semibold file:text-primary-700"
      />
    );
  }

  if (field.type === "table") {
    const headers = field.headers ?? [];
    // The English requirements table prints the minimum overall scores of Business Rules admissions.english_minimum_scores.
    const minimum = field.name === "english_table" ? englishMinimumScores() : null;
    const test = (name: string) => (/^ielts/i.test(name) ? "IELTS" : /^pte/i.test(name) ? "PTE" : /^toefl/i.test(name) ? "TOEFL" : null);
    const rows = (field.rows ?? []).map((row) => {
      const which = minimum ? test(row[0] ?? "") : null;
      return which && minimum ? [row[0], formatEnglishScore(which, minimum[which]), ...row.slice(2)] : row;
    });
    return (
      <div className="overflow-x-auto rounded-md border border-background-200">
        <table className="w-full border-collapse text-left text-xs">
          <thead className="bg-background-100 text-foreground-700">
            <tr>
              {headers.map((header) => (
                <th key={header} className="border-b border-background-200 px-3 py-2 font-semibold">
                  {header}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, rowIndex) => (
              <tr key={`${row[0] ?? "row"}-${rowIndex}`} className="border-b border-background-200 last:border-b-0">
                {row.map((cell, cellIndex) => (
                  <td key={`${cell}-${cellIndex}`} className="px-3 py-2 text-foreground-700">
                    {cell}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  }

  return (
    <input
      id={id}
      name={field.name}
      type={field.type}
      required={field.required && !locked}
      readOnly={locked}
      placeholder={field.placeholder}
      defaultValue={value ?? (field.defaultToday ? todayIso() : undefined)}
      className={`${baseFieldClass}${locked ? " bg-background-100 text-foreground-600" : ""}`}
    />
  );
}