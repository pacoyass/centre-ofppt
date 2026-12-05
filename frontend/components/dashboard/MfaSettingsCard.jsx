"use client";

import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  Copy,
  Loader2,
  QrCode,
  ShieldAlert,
  ShieldCheck,
} from "lucide-react";
import { useActionState, useEffect, useState } from "react";
import {
  disableMfaAction,
  setupMfaFormAction,
  verifyMfaSetupAction,
} from "@/actions/auth";

export function MfaSettingsCard({ mfaEnabled }) {
  const [setupState, setupFormAction, setupPending] = useActionState(
    setupMfaFormAction,
    null,
  );
  const [verifyState, verifyFormAction, verifyPending] = useActionState(
    verifyMfaSetupAction,
    null,
  );
  const [disableState, disableFormAction, disablePending] = useActionState(
    disableMfaAction,
    null,
  );

  const [showSetup, setShowSetup] = useState(false);
  const [setupData, setSetupData] = useState(null);
  const [verificationCode, setVerificationCode] = useState("");
  const [recoveryCodes, setRecoveryCodes] = useState(null);

  useEffect(() => {
    if (setupState?.status === "success") {
      setSetupData(setupState.data);
      setShowSetup(true);
    }
  }, [setupState]);

  useEffect(() => {
    if (verifyState?.status === "success") {
      setRecoveryCodes(verifyState.data.recoveryCodes);
    }
  }, [verifyState]);

  useEffect(() => {
    if (disableState?.status === "success") {
      setTimeout(() => window.location.reload(), 1500);
    }
  }, [disableState]);

  if (recoveryCodes) {
    return (
      <div className="bg-topos-surface border border-topos-success/30 rounded-3xl p-8 backdrop-blur-2xl animate-in fade-in zoom-in-95 duration-500">
        <div className="flex items-center gap-4 mb-6">
          <div className="w-12 h-12 rounded-2xl bg-topos-success-soft flex items-center justify-center border border-topos-success/30">
            <ShieldCheck className="w-6 h-6 text-topos-success" />
          </div>
          <div>
            <h3 className="text-xl font-bold text-topos-ink">MFA Enabled</h3>
            <p className="text-topos-ink-muted text-sm">
              Save these recovery codes securely.
            </p>
          </div>
        </div>

        <div className="bg-topos-surface-sunken border border-topos-line rounded-2xl p-6 mb-6">
          <p className="text-xs text-topos-ink-subtle uppercase tracking-widest font-bold mb-4">
            Recovery Codes
          </p>
          <div className="grid grid-cols-2 gap-3">
            {recoveryCodes.map((code, _i) => (
              <code
                key={code}
                className="text-sm bg-topos-surface-raised p-2 rounded-lg text-center font-mono text-topos-success border border-topos-line"
              >
                {code}
              </code>
            ))}
          </div>
        </div>

        <button
          type="button"
          onClick={() => window.location.reload()}
          className="w-full py-4 bg-topos-brand text-topos-on-brand font-bold rounded-2xl hover:bg-topos-brand/85 transition-all flex items-center justify-center gap-2"
        >
          I've saved them <ArrowRight className="w-4 h-4" />
        </button>
      </div>
    );
  }

  if (showSetup && setupData) {
    const verifyError = verifyState?.message;

    return (
      <div className="bg-topos-surface border border-topos-info/30 rounded-3xl p-8 backdrop-blur-2xl animate-in fade-in slide-in-from-right-4 duration-500">
        <div className="flex items-center justify-between mb-8">
          <div className="flex items-center gap-3">
            <QrCode className="w-5 h-5 text-topos-info" />
            <h3 className="text-xl font-bold">Setup Authenticator</h3>
          </div>
          <button
            type="button"
            onClick={() => setShowSetup(false)}
            className="text-topos-ink-muted hover:text-topos-ink transition-colors"
          >
            Cancel
          </button>
        </div>

        <div className="space-y-8">
          <div className="flex flex-col items-center">
            {/* Deliberately white: a QR code needs a light quiet zone to scan.
                This is not a themed surface, so it must stay #fff in both themes. */}
            <div className="p-4 bg-white rounded-2xl mb-4 border-4 border-topos-info/20">
              {/* biome-ignore lint/performance/noImgElement: QR code rendered by authenticator app */}
              <img
                src={setupData.qrCode}
                alt="MFA QR Code"
                className="w-48 h-48"
              />
            </div>
            <p className="text-topos-ink-muted text-xs text-center max-w-[200px]">
              Scan this QR code with Google Authenticator or Authy
            </p>
          </div>

          <div className="space-y-4">
            <div className="bg-topos-surface-raised border border-topos-line rounded-2xl p-4 flex items-center justify-between group">
              <div className="overflow-hidden">
                <p className="text-[10px] text-topos-ink-subtle uppercase font-bold tracking-widest mb-1">
                  Manual Secret
                </p>
                <p className="font-mono text-sm text-topos-ink truncate">
                  {setupData.secret}
                </p>
              </div>
              <button
                type="button"
                onClick={() => navigator.clipboard.writeText(setupData.secret)}
                className="p-2 hover:bg-topos-surface rounded-xl transition-colors"
              >
                <Copy className="w-4 h-4 text-topos-ink-subtle group-hover:text-topos-ink" />
              </button>
            </div>

            <form action={verifyFormAction} className="space-y-4">
              <input type="hidden" name="secret" value={setupData.secret} />

              <div>
                <label
                  htmlFor="mfaToken"
                  className="block text-[10px] text-topos-ink-subtle uppercase font-bold tracking-widest mb-2 px-1"
                >
                  Verification Code
                </label>
                <input
                  id="mfaToken"
                  type="text"
                  name="token"
                  maxLength={6}
                  placeholder="000000"
                  value={verificationCode}
                  onChange={(e) =>
                    setVerificationCode(e.target.value.replace(/\D/g, ""))
                  }
                  className="w-full bg-topos-surface-raised border border-topos-line focus:border-topos-info/50 rounded-2xl py-4 px-6 text-center text-2xl tracking-[0.5em] font-mono focus:outline-none transition-all"
                  required
                />
              </div>

              {verifyError && (
                <div className="p-4 bg-topos-danger-soft border border-topos-danger/20 rounded-2xl flex items-center gap-3 text-topos-ink text-sm">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <p>{verifyError}</p>
                </div>
              )}

              <button
                type="submit"
                disabled={verifyPending || verificationCode.length !== 6}
                className="w-full py-4 bg-topos-brand text-topos-on-brand font-bold rounded-2xl hover:bg-topos-brand/85 disabled:opacity-50 disabled:hover:bg-topos-brand transition-all flex items-center justify-center gap-2"
              >
                {verifyPending ? (
                  <Loader2 className="w-5 h-5 animate-spin" />
                ) : (
                  "Verify & Activate"
                )}
              </button>
            </form>
          </div>
        </div>
      </div>
    );
  }

  const setupError = setupState?.message;
  const disableError = disableState?.message;

  return (
    <section className="bg-topos-surface border border-topos-line rounded-3xl p-8 backdrop-blur-2xl animate-in fade-in slide-in-from-right-4 duration-700 delay-450">
      <div className="flex items-center gap-4 mb-6">
        <div
          className={`w-12 h-12 rounded-2xl flex items-center justify-center border transition-all ${mfaEnabled ? "bg-topos-success-soft border-topos-success/20" : "bg-topos-warning-soft border-topos-warning/20"}`}
        >
          {mfaEnabled ? (
            <ShieldCheck className="w-6 h-6 text-topos-success" />
          ) : (
            <ShieldAlert className="w-6 h-6 text-topos-warning" />
          )}
        </div>
        <div>
          <h3 className="text-xl font-bold">2-Factor Auth</h3>
          <p className="text-topos-ink-muted text-sm">
            {mfaEnabled ? "Account fully protected" : "Increased risk detected"}
          </p>
        </div>
      </div>

      <div className="p-4 bg-topos-surface-raised rounded-2xl border border-topos-line mb-6">
        <div className="flex items-center justify-between">
          <span className="text-sm text-topos-ink-muted">Status</span>
          {mfaEnabled ? (
            <span className="text-xs font-bold text-topos-success flex items-center gap-1">
              <CheckCircle2 className="w-3 h-3" /> ENABLED
            </span>
          ) : (
            <span className="text-xs font-bold text-topos-warning flex items-center gap-1">
              <AlertCircle className="w-3 h-3" /> DISABLED
            </span>
          )}
        </div>
      </div>

      {mfaEnabled ? (
        <form action={disableFormAction}>
          <button
            type="submit"
            disabled={disablePending}
            className="w-full py-4 border border-topos-line rounded-2xl text-sm font-medium hover:bg-topos-surface-raised hover:text-topos-danger transition-all flex items-center justify-center gap-2"
          >
            {disablePending ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              "Disable Multi-Factor Authentication"
            )}
          </button>
          {disableError && (
            <p className="text-topos-danger text-xs mt-4 text-center">
              {disableError}
            </p>
          )}
          {disableState?.status === "success" && (
            <p className="text-topos-success text-xs mt-4 text-center">
              MFA disabled. Reloading...
            </p>
          )}
        </form>
      ) : (
        <form action={setupFormAction}>
          <button
            type="submit"
            disabled={setupPending}
            className="w-full py-4 bg-topos-brand text-topos-on-brand font-bold rounded-2xl hover:bg-topos-brand/85 transition-all shadow-topos-2 flex items-center justify-center gap-2"
          >
            {setupPending ? (
              <Loader2 className="w-5 h-5 animate-spin" />
            ) : (
              <>
                Activate MFA Protection <ArrowRight className="w-4 h-4" />
              </>
            )}
          </button>
          {setupError && (
            <p className="text-topos-danger text-xs mt-4 text-center">
              {setupError}
            </p>
          )}
        </form>
      )}
    </section>
  );
}
