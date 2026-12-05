import { TriangleAlert } from "lucide-react";
import AuthFooter from "@/components/auth/auth-footer";
import FormHeader from "@/components/auth/form-header";
import {
  noteIconCls,
  warningStripCls,
} from "@/components/dashboard/matches/new-match-wizard/styles";
import { connectorName, type ConnectorApp } from "@/lib/auth/oauth-consent";
import { DecisionButtons } from "./decision-buttons";
import { SwitchAccountLink } from "./switch-account-link";

/** What an approved app can do, one line each, in the order the tools matter. */
const ABILITIES = [
  "Reads your matches and statistics",
  "Asks questions, which use your Ask questions",
  "Edits a match's details, never its score",
  "Starts upload drafts you finish yourself",
] as const;

const ROW_BOX =
  "border-t border-[var(--border-hairline)] py-[7px] first:border-t-0 first:pt-0";
const ROW = `text-body-sm ${ROW_BOX}`;
/**
 * The quieter last row. `text-body-sm` sets its own colour outside any
 * layer, so a colour utility beside it loses: this row states the same size
 * and takes `--ink-600` itself.
 */
const ROW_MUTED = `text-[12px] leading-[1.5] text-[var(--ink-600)] ${ROW_BOX}`;

const INK = "text-[var(--ink-900)]";

/**
 * What `/oauth/consent` draws: who is asking, as which account, what they
 * could do, where the person is sent back to, and the two buttons. Split
 * from the page so `/design/oauth-consent` can show it on fixtures.
 *
 * A hosted app is named by `connectorName()` — this app's own word for the
 * allowlisted callback — and the title asks about it by that name. A
 * loopback client has no callback that proves who it is, so its registered
 * name is printed as a claim ("an app calling itself…") under a title that
 * says what is actually known: it is an app on this computer. That case also
 * carries the one yellow line, because "did I just start this?" is the only
 * check the person can make.
 *
 * The account sentence ends with the way to use another account: switch,
 * then connect again from the app (`SwitchAccountLink` says why it does not
 * return here). An account with no email is still told it is signed in.
 */
export function ConsentView({
  connector,
  clientName,
  email,
  returnsTo,
  authorizationId,
  action,
}: {
  connector: ConnectorApp | null;
  /** The client's registered name: free text, shown only as a claim. */
  clientName: string;
  email: string | undefined;
  /** The callback's host (with its port), or null when it has none. */
  returnsTo: string | null;
  authorizationId: string;
  action: (formData: FormData) => Promise<void>;
}) {
  const name = connectorName(connector);
  const host = returnsTo ? (
    <span className={`font-mono text-[11px] ${INK}`}>{returnsTo}</span>
  ) : null;

  return (
    <div
      className="flex w-full max-w-[360px] flex-col gap-[28px]"
      style={{ animation: "fadeUp 0.5s ease-out" }}
    >
      <FormHeader
        eyebrow="Connect an app"
        title={
          name
            ? `Allow ${name} to Use Your Account?`
            : "Allow an App on This Computer?"
        }
        description={
          <>
            {name ? (
              email ? (
                <>
                  Signed in as <span className={INK}>{email}</span>.
                </>
              ) : (
                <>You are signed in.</>
              )
            ) : (
              <>
                An app calling itself <span className={INK}>{clientName}</span>{" "}
                wants to use{" "}
                {email ? (
                  <>
                    Advantage as <span className={INK}>{email}</span>
                  </>
                ) : (
                  <>your Advantage account</>
                )}
                .
              </>
            )}{" "}
            To use another account, <SwitchAccountLink /> and{" "}
            {name ? `connect again from ${name}` : "start it again"}.
          </>
        }
      />

      <div className="flex flex-col gap-[14px]">
        <ul className="flex flex-col">
          {ABILITIES.map((ability) => (
            <li key={ability} className={ROW}>
              {ability}
            </li>
          ))}
          <li className={ROW_MUTED}>Cannot delete a match or its statistics</li>
        </ul>

        {name ? (
          <p className="text-body-sm">
            <span className={INK}>
              Allow only a connection you started yourself.
            </span>
            {host ? <> You&apos;ll return to {host}.</> : null}
          </p>
        ) : (
          <>
            <p role="note" className={warningStripCls}>
              <TriangleAlert
                className={noteIconCls}
                strokeWidth={1.5}
                aria-hidden="true"
              />
              <span>
                Only allow this if you just started it on this computer.
              </span>
            </p>
            {host ? (
              <p className="text-body-sm">
                You&apos;ll return to {host}, on this computer.
              </p>
            ) : null}
          </>
        )}
      </div>

      <form action={action} className="flex flex-col gap-[16px]">
        <input type="hidden" name="authorization_id" value={authorizationId} />
        <DecisionButtons connector={connector} />
        <AuthFooter>
          <span className="text-micro">
            Stays connected until you disconnect it in Settings › Connections.
          </span>
        </AuthFooter>
      </form>
    </div>
  );
}
