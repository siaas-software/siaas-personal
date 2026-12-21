"use client";
import { useEffect, useRef, useState } from "react";
import { Button, Checkbox, Field, Input } from "@fluentui/react-components";
import { CopyRegular } from "@fluentui/react-icons";
import { administer, type Context } from "./mcp-client-enrollment";
type T = Context["t"];

export function PublicValue({
  value,
  label,
  t,
}: {
  value: string;
  label: string;
  t: T;
}) {
  const [result, set] = useState<"ok" | "failed">();
  const copy = async () => {
    set(undefined);
    try {
      if (window.siaasDesktop) {
        if (!(await window.siaasDesktop.copyConnection(value))) throw Error();
      } else await navigator.clipboard.writeText(value);
      set("ok");
    } catch {
      set("failed");
    }
  };
  return (
    <div>
      <div className="mcp-line">
        <code>{value}</code>
        <Button
          aria-label={label}
          title={label}
          icon={<CopyRegular />}
          onClick={copy}
        />
      </div>
      {result && (
        <small role="status">
          {result === "ok"
            ? t("Copied", "Copiato")
            : t(
                "Copy failed. Select the text and copy it manually.",
                "Copia non riuscita. Seleziona il testo e copialo manualmente.",
              )}
        </small>
      )}
    </div>
  );
}

type State = {
  instance: "primary" | "secondary";
  scopes: string[];
  trust: null | {
    endpoint: string;
    fingerprint: string;
    thumb: string;
    callback: string;
    client?: string;
    scope?: string;
    until?: number;
  };
};
type Confirmation = { title: string; detail: string; run: () => void };
export function PeerSettings({
  t,
  confirm,
}: {
  t: T;
  confirm: (value: Confirmation) => void;
}) {
  const [data, setData] = useState<State>();
  const [note, setNote] = useState(""),
    [failed, setFailed] = useState(false),
    [busy, setBusy] = useState(false);
  const [client, setClient] = useState(""),
    [selected, setSelected] = useState(["projects.read"]);
  const [port, setPort] = useState<string>(),
    [callback, setCallback] = useState<string>();
  const [cert, setCert] = useState<{ pem: string; fingerprint: string }>(),
    [approved, setApproved] = useState(false);
  const lock = useRef(false);
  useEffect(() => {
    let live = true;
    administer<State>("peerStatus")
      .then((d) => {
        if (live) setData(d);
      })
      .catch(() => {
        if (live) setFailed(true);
      });
    return () => {
      live = false;
    };
  }, []);
  const peer = data?.trust;
  const secondary = data?.instance === "secondary";
  const name = secondary
    ? t("Secondary", "Secondaria")
    : t("Primary", "Principale");
  const listener = Number(port ?? (secondary ? 28976 : 8976)),
    redirect = Number(callback ?? (secondary ? 28001 : 17861));
  const range = secondary ? "28000–28999" : "1024–27999 / 29000–65535";
  const valid = (n: number) =>
    Number.isInteger(n) &&
    n >= 1024 &&
    n <= 65535 &&
    secondary === (n >= 28000 && n <= 28999);
  const clear = () => {
    setApproved(false);
    setCert(undefined);
    setClient("");
    setSelected(["projects.read"]);
  };
  async function run(action: string, input: object, success: string) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setFailed(false);
    setNote(
      action === "peerAuthorize"
        ? t(
            "Review the request now in the destination’s MCP Server settings.",
            "Controlla ora la richiesta in Server MCP sull’istanza di destinazione.",
          )
        : "",
    );
    try {
      const result = await administer<State>(
        action,
        input,
        AbortSignal.timeout(95000),
      );
      clear();
      setData(result);
      setNote(success);
    } catch {
      setNote("");
      setFailed(true);
      try {
        setData(await administer<State>("peerStatus"));
      } catch {
        setData(undefined);
      }
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  async function inspect(file?: File) {
    clear();
    setNote("");
    setFailed(false);
    if (!file) return;
    setBusy(true);
    try {
      if (file.size > 2048) throw Error();
      const pem = (await file.text()).replaceAll("\r\n", "\n");
      if (
        !/^-----BEGIN CERTIFICATE-----\n[A-Za-z0-9+\/=\n]+-----END CERTIFICATE-----\n?$/.test(
          pem,
        )
      )
        throw Error();
      const preview = await administer<{ fingerprint: string }>("peerInspect", {
        pem,
      });
      setCert({ pem, fingerprint: preview.fingerprint });
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }
  const forget = (
    <Button
      disabled={busy}
      onClick={() =>
        confirm({
          title: t("Remove local trust", "Rimuovi fiducia locale"),
          detail: t(
            "This deletes the local key and grant. Revoke the client separately on the destination. A new connection requires fingerprint verification and a new registration.",
            "Elimina la chiave e il consenso locali. Revoca il client anche sulla destinazione. Per riconnetterti verifica l’impronta e registra un nuovo client.",
          ),
          run: () =>
            run(
              "peerForget",
              { thumb: peer?.thumb ?? null, confirmed: true },
              t("Local trust removed", "Fiducia locale rimossa"),
            ),
        })
      }
    >
      {t("Remove local trust", "Rimuovi fiducia locale")}
    </Button>
  );
  const connected = !!peer?.until && peer.until > Date.now();
  const idLabel = t("Public client ID", "ID client pubblico");
  return (
    <details>
      <summary>
        {t(
          "Connect to another Personal instance",
          "Collega un’altra istanza Personal",
        )}
      </summary>
      <div className="mcp-stack" aria-busy={busy}>
        <p>
          {t(
            "One-way authentication only. Enable the destination in its own Settings. This instance can keep its server off.",
            "Solo autenticazione in uscita. Abilita la destinazione nelle sue impostazioni. Il server di questa istanza può restare spento.",
          )}
        </p>
        {note && <p role="status">{note}</p>}
        {failed && (
          <p role="alert">
            {t(
              "Connection not confirmed. Check the public certificate, ports, registration and consent. After a certificate or key change, revoke the old client and remove local trust.",
              "Connessione non confermata. Verifica certificato pubblico, porte, registrazione e consenso. Se il certificato o la chiave sono cambiati, revoca il vecchio client e rimuovi la fiducia locale.",
            )}
          </p>
        )}
        {!data ? (
          failed ? (
            forget
          ) : null
        ) : (
          <>
            <strong>
              {t("Destination", "Destinazione")} · {name}
            </strong>
            {!peer ? (
              <fieldset disabled={busy} className="mcp-stack">
                <p>
                  {t(
                    "Export the public PEM in the destination’s MCP Server settings. Select it here and compare all 32 fingerprint bytes there before trusting it.",
                    "Esporta il PEM pubblico da Server MCP sulla destinazione. Selezionalo qui e confronta tutti i 32 byte dell’impronta con la destinazione prima di confermare.",
                  )}
                </p>
                <Field
                  label={t(
                    "Public certificate (.pem)",
                    "Certificato pubblico (.pem)",
                  )}
                >
                  <input
                    type="file"
                    accept=".pem"
                    onChange={(e) => {
                      const f = e.currentTarget.files?.[0];
                      e.currentTarget.value = "";
                      void inspect(f);
                    }}
                  />
                </Field>
                <div className="mcp-grid">
                  <Field
                    label={t("Destination port", "Porta destinazione")}
                    hint={range}
                  >
                    <Input
                      type="number"
                      value={port ?? String(listener)}
                      onChange={(_, d) => {
                        setApproved(false);
                        setPort(d.value);
                      }}
                    />
                  </Field>
                  <Field
                    label={t("Callback port", "Porta callback")}
                    hint={range}
                  >
                    <Input
                      type="number"
                      value={callback ?? String(redirect)}
                      onChange={(_, d) => {
                        setApproved(false);
                        setCallback(d.value);
                      }}
                    />
                  </Field>
                </div>
                {cert && (
                  <>
                    <strong>
                      {t("Certificate fingerprint", "Impronta del certificato")}{" "}
                      · SHA-256
                    </strong>
                    <code>{cert.fingerprint}</code>
                    <code>https://127.0.0.1:{listener}/mcp</code>
                    <Checkbox
                      checked={approved}
                      label={t(
                        "I verified the destination and full fingerprint",
                        "Ho verificato la destinazione e l’intera impronta",
                      )}
                      onChange={(_, d) => setApproved(d.checked === true)}
                    />
                    <Button
                      appearance="primary"
                      disabled={
                        !approved ||
                        busy ||
                        !valid(listener) ||
                        !valid(redirect) ||
                        listener === redirect
                      }
                      onClick={() =>
                        run(
                          "peerTrust",
                          {
                            target: {
                              ...cert,
                              instance: data.instance,
                              port: listener,
                            },
                            port: redirect,
                            confirmed: true,
                          },
                          t(
                            "Trust saved. Register a DPoP client on the destination.",
                            "Fiducia salvata. Registra un client DPoP sulla destinazione.",
                          ),
                        )
                      }
                    >
                      {t("Trust this instance", "Autorizza questa istanza")}
                    </Button>
                  </>
                )}
              </fieldset>
            ) : (
              <>
                <code>{peer.endpoint}</code>
                <span>
                  {t("Certificate fingerprint", "Impronta del certificato")} ·
                  SHA-256
                </span>
                <code>{peer.fingerprint}</code>
                <strong>
                  {t("Exact OAuth callback", "Callback OAuth esatto")}
                </strong>
                <PublicValue
                  t={t}
                  value={peer.callback}
                  label={t("Copy callback", "Copia callback")}
                />
                <strong>
                  {t(
                    "DPoP public key thumbprint",
                    "Impronta chiave pubblica DPoP",
                  )}
                </strong>
                <PublicValue
                  t={t}
                  value={peer.thumb}
                  label={t("Copy DPoP thumbprint", "Copia impronta DPoP")}
                />
                {peer.client && (
                  <>
                    <strong>{idLabel}</strong>
                    <PublicValue
                      t={t}
                      value={peer.client}
                      label={t("Copy public ID", "Copia ID pubblico")}
                    />
                  </>
                )}
                {connected ? (
                  <>
                    <p>
                      {peer.scope} ·{" "}
                      {t("Grant saved until", "Consenso salvato fino al")}{" "}
                      {new Date(peer.until!).toLocaleString()}.{" "}
                      {t(
                        "Check to confirm it is still active.",
                        "Verifica che sia ancora attivo.",
                      )}
                    </p>
                    <div className="mcp-line">
                      <Button
                        disabled={busy}
                        onClick={() =>
                          run(
                            "peerRefresh",
                            { thumb: peer.thumb },
                            t(
                              "Grant renewed and verified",
                              "Consenso rinnovato e verificato",
                            ),
                          )
                        }
                      >
                        {t("Refresh and verify", "Rinnova e verifica")}
                      </Button>
                      <Button
                        disabled={busy}
                        onClick={() =>
                          confirm({
                            title: t("Revoke grant", "Revoca consenso"),
                            detail: t(
                              "End this grant on the destination. The registration remains.",
                              "Termina questo consenso sulla destinazione. La registrazione rimane.",
                            ),
                            run: () =>
                              run(
                                "peerRevoke",
                                { thumb: peer.thumb },
                                t(
                                  "Revocation request completed",
                                  "Richiesta di revoca completata",
                                ),
                              ),
                          })
                        }
                      >
                        {t("Revoke grant", "Revoca consenso")}
                      </Button>
                    </div>
                  </>
                ) : (
                  <>
                    {!peer.client && (
                      <>
                        <p>
                          {t(
                            "Register these two public values in Add client on the destination. Select DPoP and the minimum project rights. Paste the resulting public ID below.",
                            "Registra questi due valori pubblici in Aggiungi client sulla destinazione. Scegli DPoP e i permessi minimi sul progetto. Incolla qui l’ID pubblico ottenuto.",
                          )}
                        </p>
                        <Field label={idLabel}>
                          <Input
                            disabled={busy}
                            autoComplete="off"
                            maxLength={36}
                            value={client}
                            onChange={(_, d) => setClient(d.value.trim())}
                          />
                        </Field>
                      </>
                    )}
                    <details>
                      <summary>
                        {t("Requested permissions", "Permessi richiesti")} (
                        {selected.length})
                      </summary>
                      {data.scopes.map((s) => (
                        <div key={s}>
                          <Checkbox
                            disabled={busy}
                            label={s}
                            checked={selected.includes(s)}
                            onChange={(_, d) =>
                              setSelected((old) =>
                                d.checked
                                  ? [...old, s]
                                  : old.filter((k) => k !== s),
                              )
                            }
                          />
                        </div>
                      ))}
                    </details>
                    <p>{selected.join(" · ")}</p>
                    <Button
                      appearance="primary"
                      disabled={
                        busy ||
                        !selected.length ||
                        !(peer.client || client.length === 36)
                      }
                      onClick={() =>
                        run(
                          "peerAuthorize",
                          {
                            thumb: peer.thumb,
                            client: peer.client || client,
                            scope: data.scopes
                              .filter((s) => selected.includes(s))
                              .join(" "),
                          },
                          t(
                            "DPoP authentication verified",
                            "Autenticazione DPoP verificata",
                          ),
                        )
                      }
                    >
                      {t("Request consent", "Richiedi consenso")}
                    </Button>
                  </>
                )}
                <div>{forget}</div>
              </>
            )}
          </>
        )}
      </div>
    </details>
  );
}
