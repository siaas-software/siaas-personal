"use client";
import { useEffect, useRef, useState } from "react";
import { Button, Checkbox, Field, Input } from "@fluentui/react-components";
import { savePublicRequest } from "./personal-pairing";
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
    refreshRemaining?: number;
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
  const [now, clock] = useState(Date.now);
  useEffect(() => {
    if (!peer?.until) return;
    const id = setInterval(() => clock(Date.now()), 1000);
    return () => clearInterval(id);
  }, [peer?.until]);
  const connected = !!peer?.until && peer.until > Math.max(now, Date.now());
  const phase = !data
    ? t("Checking", "Verifica")
    : !peer
      ? t("Set up", "Configura")
      : connected
        ? t("Grant saved", "Consenso salvato")
        : peer.until
          ? t("Expired", "Scaduto")
          : peer.client
            ? t("Consent required", "Consenso richiesto")
            : t("Registration required", "Registrazione richiesta");
  const idLabel = t("Public client ID", "ID client pubblico");
  return (
    <details className="mcp-peer">
      <summary>
        {t(
          "Connect to another Personal instance",
          "Collega un’altra istanza Personal",
        )}
        <span className="mcp-phase">
          {failed ? t("Check connection", "Verifica connessione") : phase}
        </span>
      </summary>
      <div className="mcp-stack" aria-busy={busy}>
        <p>
          {t(
            "This connection sends requests. Start the server on the destination. Your own server can stay off.",
            "Questa connessione invia richieste. Avvia il server sulla destinazione. Il tuo server può restare spento.",
          )}
        </p>
        {note && (!peer?.until || connected) && <p role="status">{note}</p>}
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
              <span className="mcp-phase">
                {!peer
                  ? t("1 · Verify certificate", "1 · Verifica certificato")
                  : !peer.client
                    ? t("2 · Register client", "2 · Registra client")
                    : !connected
                      ? t("3 · Request consent", "3 · Richiedi consenso")
                      : t("DPoP · Outgoing", "DPoP · In uscita")}
              </span>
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
                  <div className="mcp-line">
                    <Button
                      type="button"
                      onClick={(e) =>
                        (
                          e.currentTarget.nextElementSibling as HTMLInputElement
                        ).click()
                      }
                    >
                      {t("Select PEM", "Seleziona PEM")}
                    </Button>
                    <input
                      hidden
                      type="file"
                      accept=".pem"
                      onChange={(e) => {
                        const f = e.currentTarget.files?.[0];
                        e.currentTarget.value = "";
                        void inspect(f);
                      }}
                    />
                  </div>
                </Field>
                <details>
                  <summary>
                    {t("Advanced ports", "Porte avanzate")} · {listener} /{" "}
                    {redirect}
                  </summary>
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
                </details>
                {(!valid(listener) ||
                  !valid(redirect) ||
                  listener === redirect) && (
                  <p role="alert">
                    {t(
                      "Use two distinct ports in the permitted range.",
                      "Usa due porte diverse nell’intervallo consentito.",
                    )}
                  </p>
                )}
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
                {connected && (
                  <p className="mcp-note">
                    {t(
                      "Open a project, then Configuration → MCP → Remote Personal operations. Discover operations and review each request before sending.",
                      "Apri un progetto, poi Configurazione → MCP → Operazioni Personal remote. Cerca le operazioni e controlla ogni richiesta prima di inviarla.",
                    )}
                  </p>
                )}
                {!peer.client && (
                  <div className="mcp-note">
                    <p>
                      {t(
                        "On the destination choose Add client and import this public request. Compare both values below before selecting permissions.",
                        "Sulla destinazione scegli Aggiungi client e importa questa richiesta pubblica. Confronta entrambi i valori sotto prima di scegliere i permessi.",
                      )}
                    </p>
                    <Button
                      disabled={busy}
                      onClick={() => savePublicRequest(peer)}
                    >
                      {t("Export public request", "Esporta richiesta pubblica")}
                    </Button>
                  </div>
                )}
                <details key={peer.client || "new"} open={!peer.client}>
                  <summary>
                    {t(
                      "Public connection details",
                      "Dati pubblici di connessione",
                    )}
                  </summary>
                  <div className="mcp-stack">
                    <span>
                      {t("Certificate fingerprint", "Impronta del certificato")}{" "}
                      · SHA-256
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
                  </div>
                </details>
                {connected ? (
                  <>
                    <p>
                      {peer.scope} ·{" "}
                      {t("Grant saved until", "Consenso salvato fino al")}{" "}
                      {new Date(peer.until!).toLocaleString(
                        t("en-GB", "it-IT"),
                      )}
                      .{" "}
                      {t(
                        "Check to confirm it is still active.",
                        "Verifica che sia ancora attivo.",
                      )}
                    </p>
                    {peer.refreshRemaining !== undefined && (
                      <p role="alert" className="mcp-note">
                        {t(
                          `Remaining refreshes at last check: ${peer.refreshRemaining}. If exhausted, stop and wait for previous refresh records to expire.`,
                          `Rinnovi disponibili all’ultima verifica: ${peer.refreshRemaining}. Se esauriti, fermati e attendi la scadenza dei rinnovi precedenti.`,
                        )}
                      </p>
                    )}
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
                            "Alternatively enter the callback and DPoP thumbprint manually. Paste only the public client ID from Registered clients.",
                            "In alternativa inserisci a mano callback e impronta DPoP. Incolla solo l’ID client pubblico da Client registrati.",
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
                    <p className="settings-hint">
                      {t(
                        "Request only permissions assigned on the destination. Approve there within one minute.",
                        "Richiedi solo i permessi assegnati sulla destinazione. Approva lì entro un minuto.",
                      )}
                    </p>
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
                        !(
                          peer.client ||
                          /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(
                            client,
                          )
                        )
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
