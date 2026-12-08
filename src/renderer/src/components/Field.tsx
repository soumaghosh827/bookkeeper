import {
  Children,
  cloneElement,
  isValidElement,
  useId,
  type CSSProperties,
  type ReactElement,
  type ReactNode,
} from "react";

/**
 * One labelled form row. Links label, hint and error to the control, so a
 * click on the label focuses the input and screen readers read all three.
 *
 *   <Field label="Unit name" hint="You can add more units later">
 *     <input value={v} onChange={…} />
 *   </Field>
 *
 * Wrapped control (e.g. password + eye button): pass a function instead.
 *   <Field label="Password">{(a) => <div className="pw-wrap"><input {...a} /> …</div>}</Field>
 *
 * group: the label names several controls (e.g. a list of file names).
 * Renders a span + role="group"; give each control its own aria-label.
 */
export type FieldA11y = {
  id: string;
  "aria-describedby"?: string;
  "aria-invalid"?: true;
};

type ControlProps = { id?: string; "aria-describedby"?: string };

export default function Field({
  label,
  hint,
  error,
  group,
  className,
  style,
  children,
}: {
  label: ReactNode;
  hint?: ReactNode;
  error?: ReactNode; // shown under the control in red, read out once
  group?: boolean;
  className?: string;
  style?: CSSProperties;
  children: ReactNode | ((a: FieldA11y) => ReactNode);
}) {
  const base = useId();
  const labelId = `${base}-label`;
  const hintId = hint ? `${base}-hint` : undefined;
  const errorId = error ? `${base}-error` : undefined;
  const describedBy = join(errorId, hintId);
  const cls = className ? `field ${className}` : "field";

  const messages = (
    <>
      {hint && (
        <span id={hintId} className="field-hint">
          {hint}
        </span>
      )}
      {error && (
        <span id={errorId} className="field-error" role="alert">
          {error}
        </span>
      )}
    </>
  );

  if (group) {
    return (
      <div
        className={cls}
        style={style}
        role="group"
        aria-labelledby={labelId}
        aria-describedby={describedBy}
      >
        <span id={labelId} className="field-label">
          {label}
        </span>
        {typeof children === "function" ? null : children}
        {messages}
      </div>
    );
  }

  const inputId = `${base}-input`;
  let control: ReactNode;
  let forId = inputId;

  if (typeof children === "function") {
    control = children({
      id: inputId,
      "aria-describedby": describedBy,
      ...(error ? { "aria-invalid": true as const } : null),
    });
  } else {
    const only = Children.only(children); // throws in dev if not one element
    if (!isValidElement<ControlProps>(only)) return null;
    const el = only as ReactElement<ControlProps>;
    forId = el.props.id ?? inputId;
    control = cloneElement(el, {
      id: forId,
      "aria-describedby": join(el.props["aria-describedby"], describedBy),
      ...(error ? { "aria-invalid": true } : null),
    } as ControlProps);
  }

  return (
    <div className={cls} style={style}>
      <label id={labelId} htmlFor={forId}>
        {label}
      </label>
      {control}
      {messages}
    </div>
  );
}

function join(...ids: (string | undefined)[]): string | undefined {
  const s = ids.filter(Boolean).join(" ");
  return s || undefined;
}