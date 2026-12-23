"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  Badge,
  Button,
  Field,
  Input,
  Switch,
} from "@fluentui/react-components";
import {
  ArrowDownloadRegular,
  ArrowSyncRegular,
  AddRegular,
} from "@fluentui/react-icons";
import { PublicValue, PeerSettings } from "./mcp-peer-settings";
import { SettingsRow, SettingsSection } from "./settings-controls";
import {
  administer,
  Enrollment,
  describe,
  type Context,
} from "./mcp-client-enrollment";
import type { Status } from "@/lib/local/inbound/settings";
import "./mcp-server-settings.css";

export default function McpServerSettings({
  italian,
  projects,
  assistants,
}: { italian: boolean } & Omit<Context, "t">) {
  const t = (en: string, it: string) => (italian ? it : en);
  const context = { projects, assistants, t };
  const [data, setData] = useState<Status>(),
    [editing, setEditing] = useState(false),
    [changing, setBusy] = useState(false);
  const [message, setMessage] = useState(""),
    [error, setError] = useState(""),
    [port, setPort] = useState<string>();
  const [confirm, setConfirm] = useState<{
    title: string;
    detail: string;
    run: () => void;
  }>();
  const lock = useRef(false),
    seq = useRef(0),
    dialog = useRef<HTMLDialogElement>(null);
  const read = useCallback(async () => {
    const ticket = ++seq.current;
    try {
      const next = await administer<Status>(
        "status",
        {},
        AbortSignal.timeout(6000),
      );
      if (seq.current === ticket) setData(next);
    } catch {
      if (seq.current === ticket) setData(undefined);
    }
  }, []);
  useEffect(() => {
    void read();
    const id = setInterval(() => {
      if (!document.hidden && !lock.current) void read();
    }, 3000);
    return () => {
      clearInterval(id);
      seq.current++;
    };
  }, [read]);
  useEffect(() => {
    if (confirm) dialog.current?.showModal();
    else dialog.current?.close();
  }, [confirm]);
  const date = (n: number) =>
    new Date(n).toLocaleString(italian ? "it-IT" : "en-GB", {
      dateStyle: "medium",
      timeStyle: "short",
    });
  async function change(action: string, params: object = {}, done = "") {
    if (lock.current) return;
    lock.current = true;
    seq.current++;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      await administer(action, params);
      setMessage(done);
      if (action === "register" || action === "configure") setEditing(false);
      if (action === "configure") setPort(undefined);
    } catch {
      setError(
        action === "start" || action === "restart"
          ? t(
              "Could not start. Check the certificate, port and profile owner, then retry.",
              "Avvio non riuscito. Controlla certificato, porta e proprietario del profilo, poi riprova.",
            )
          : action === "register"
            ? t(
                "Registration failed. Check the callback, key and current project permissions.",
                "Registrazione non riuscita. Controlla callback, chiave e permessi attuali del progetto.",
              )
            : t(
                "Change not confirmed. Check the current status before retrying.",
                "Modifica non confermata. Controlla lo stato prima di riprovare.",
              ),
      );
    } finally {
      await read();
      lock.current = false;
      setBusy(false);
    }
  }
  if (!data)
    return (
      <section className="panel settings-panel">
        <h2>{t("MCP Server", "Server MCP")}</h2>
        <p role="status">
          {t(
            "Waiting for the desktop owner. If the CLI is running the profile, stop it before opening Settings.",
            "In attesa del desktop. Se la CLI gestisce il profilo, arrestala prima di aprire le impostazioni.",
          )}
        </p>
        <Button onClick={() => read()}>{t("Retry", "Riprova")}</Button>
      </section>
    );
  const { settings, certificate: cert, running, clients, pending } = data;
  const busy = changing || !!data.shutdownPending;
  const secondary = data.instance === "secondary";
  const range = secondary ? "28000–28999" : "1024–27999 / 29000–65535";
  const { enabled } = settings;
  const endpoint = "https://" + settings.host + ":" + settings.port + "/mcp";
  const valid = cert?.valid && cert.expires > Date.now();
  const replace = () =>
    change(
      "certificate",
      { previous: cert?.fingerprint ?? null },
      t(
        "Certificate created. Verify the new fingerprint before connecting.",
        "Certificato creato. Verifica la nuova impronta prima di connetterti.",
      ),
    );
  const toggle = () =>
    change(
      "configure",
      { settings: { ...settings, enabled: !enabled } },
      enabled
        ? t(
            "Server disabled. Grants invalidated.",
            "Server disabilitato. Consensi invalidati.",
          )
        : t(
            "Enabled. Choose Start when ready.",
            "Abilitato. Scegli Avvia quando vuoi.",
          ),
    );
  const enabledLabel = t("Enable MCP Server", "Abilita server MCP");
  const state = data.shutdownPending
    ? t("Stop incomplete", "Arresto incompleto")
    : !enabled
      ? t("Disabled", "Disabilitato")
      : !valid
        ? t("Certificate error", "Errore certificato")
        : running
          ? t("Running", "In esecuzione")
          : t("Stopped", "Arrestato");
  const warning = t(
    "Stop the server and invalidate all grants? Clients will need fresh consent.",
    "Arrestare il server e invalidare tutte le autorizzazioni? I client dovranno ottenere un nuovo consenso.",
  );
  const exportPem = () => {
    if (!cert || !valid) return;
    const url = URL.createObjectURL(
      new Blob([cert.pem], { type: "application/x-pem-file" }),
    );
    const link = document.createElement("a");
    link.download =
      "siaas-personal-" + data.instance + "-" + settings.port + ".pem";
    link.href = url;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  };
  const connection = (value: string, label: string) => (
    <PublicValue key={value} t={t} value={value} label={label} />
  );
  return (
    <section className="panel settings-panel mcp-settings" aria-busy={changing}>
      <div className="mcp-line mcp-heading">
        <h2>{t("MCP Server", "Server MCP")}</h2>
        <Badge
          appearance="tint"
          color={
            enabled && valid && running
              ? "success"
              : enabled && !valid
                ? "danger"
                : "informative"
          }
        >
          {state}
        </Badge>
      </div>
      <div className="mcp-identity">
        <div>
          <small>{t("Current profile", "Profilo in uso")}</small>
          <strong>
            {secondary
              ? t("Secondary instance", "Istanza secondaria")
              : t("Primary instance", "Istanza principale")}
          </strong>
        </div>
        <div>
          <small>{t("Local port", "Porta locale")}</small>
          <strong>{settings.port}</strong>
        </div>
        <div>
          <small>{t("Owner", "Gestione")}</small>
          <strong>Desktop</strong>
        </div>
      </div>
      <details>
        <summary>{t("Manage instances", "Gestisci istanze")}</summary>
        <p className="settings-hint">
          {t(
            "Each installation opens its own profile. Use the other launcher to switch. Close this desktop before starting the same profile from the CLI.",
            "Ogni installazione apre il proprio profilo. Per cambiare, avvia l’altra installazione. Chiudi questa finestra prima di avviare lo stesso profilo dalla CLI.",
          )}
        </p>
        <code>siaas status personal --instance {data.instance}</code>
      </details>
      <div role="status" className="mcp-pending">
        {pending.length > 0 &&
          t("Review incoming requests", "Controlla le richieste in arrivo")}
      </div>
      {pending.length > 0 && (
        <SettingsSection
          title={t("Authorization requests", "Richieste di autorizzazione")}
        >
          {pending.map((req) => {
            const client = clients.find((c) => c.id === req.client);
            if (!client) return null;
            return (
              <div key={req.id} className="mcp-note mcp-stack">
                <strong>
                  {client.name} · {client.mode === "bearer" ? "Bearer" : "DPoP"}
                </strong>
                <span>{t("Public client ID", "ID client pubblico")}</span>
                <code>{client.id}</code>
                <span>
                  {t("Exact OAuth callback", "Callback OAuth esatto")}
                </span>
                <code>{client.redirect}</code>
                {client.mode !== "bearer" && (
                  <>
                    <span>
                      {t(
                        "DPoP public key thumbprint",
                        "Impronta chiave pubblica DPoP",
                      )}
                    </span>
                    <code>{client.thumb}</code>
                  </>
                )}
                <strong>
                  {t("Requested permissions", "Permessi richiesti")} ·{" "}
                  {req.scope}
                </strong>
                {client.rights
                  .filter((r) => req.scope.split(" ").includes(r.operation))
                  .map((r, i) => (
                    <span key={i}>
                      {describe(r, context)} · {r.project} {r.assistant}
                    </span>
                  ))}
                <span>
                  {t(
                    "Approve only a connection you just requested. This replaces any previous grant.",
                    "Approva solo la connessione appena richiesta. Il consenso sostituisce quello precedente.",
                  )}
                </span>
                <div className="mcp-line">
                  {[false, true].map((allow) => (
                    <Button
                      key={String(allow)}
                      appearance={allow ? "primary" : "secondary"}
                      disabled={busy || !valid}
                      onClick={() =>
                        change(
                          "consent",
                          { id: req.id, allow },
                          allow
                            ? t("Consent granted", "Consenso concesso")
                            : t("Request refused", "Richiesta rifiutata"),
                        )
                      }
                    >
                      {allow ? t("Approve", "Approva") : t("Refuse", "Rifiuta")}
                    </Button>
                  ))}
                </div>
              </div>
            );
          })}
        </SettingsSection>
      )}
      <PeerSettings t={t} confirm={setConfirm} />
      {data.shutdownPending && (
        <div role="alert" className="mcp-note">
          <p>
            {t(
              "Requests are blocked. Complete the stop before restarting or changing settings.",
              "Richieste bloccate. Completa l’arresto prima di riavviare o modificare le impostazioni.",
            )}
          </p>
          <Button
            disabled={changing}
            onClick={() =>
              change("stop", {}, t("Server stopped", "Server arrestato"))
            }
          >
            {t("Retry stop", "Riprova arresto")}
          </Button>
        </div>
      )}
      <h3>{t("Receive connections", "Ricevi connessioni")}</h3>
      <p className="settings-hint">
        {data.shutdownPending
          ? null
          : data.damaged
            ? t(
                "Recover the certificate before starting.",
                "Ripristina il certificato prima dell’avvio.",
              )
            : !cert
              ? t(
                  "First create a certificate below. Then enable the server and choose Start.",
                  "Crea il certificato qui sotto. Poi abilita il server e scegli Avvia.",
                )
              : !valid
                ? t(
                    "Disable the server before renewing the certificate.",
                    "Disabilita il server prima di rinnovare il certificato.",
                  )
                : !enabled
                  ? t(
                      "Enable the server only to receive requests on this device.",
                      "Abilita il server solo per ricevere richieste su questo dispositivo.",
                    )
                  : !running
                    ? t(
                        "Start the server to accept local requests. If the port is occupied, check the other process before retrying.",
                        "Avvia il server per ricevere richieste locali. Se la porta è occupata, controlla l’altro processo prima di riprovare.",
                      )
                    : t(
                        "Stopping keeps registrations. Disabling also invalidates grants.",
                        "L’arresto conserva le registrazioni. La disabilitazione invalida anche i consensi.",
                      )}
      </p>
      {error && (
        <p role="alert" className="mcp-note">
          {error}
        </p>
      )}
      {message && <p role="status">{message}</p>}
      <SettingsRow
        label={enabledLabel}
        hint={t(
          "Local HTTPS only. Enabling does not start the listener.",
          "Solo HTTPS locale. Dopo l’abilitazione avvia il server.",
        )}
      >
        <div className="mcp-line">
          <Switch
            aria-label={enabledLabel}
            checked={enabled}
            disabled={busy || (!enabled && !valid)}
            onChange={() =>
              enabled
                ? setConfirm({
                    title: t("Disable server", "Disabilita server"),
                    detail: warning,
                    run: toggle,
                  })
                : toggle()
            }
          />
          {enabled && (
            <Button
              appearance={running ? "secondary" : "primary"}
              disabled={busy || (!running && !valid)}
              onClick={() =>
                change(
                  running ? "stop" : "start",
                  {},
                  running
                    ? t("Server stopped", "Server arrestato")
                    : t("Server started", "Server avviato"),
                )
              }
            >
              {running ? t("Stop", "Arresta") : t("Start", "Avvia")}
            </Button>
          )}
          {running && valid && (
            <Button
              disabled={busy}
              onClick={() =>
                change("restart", {}, t("Server restarted", "Server riavviato"))
              }
            >
              {t("Restart", "Riavvia")}
            </Button>
          )}
          <Button
            icon={<ArrowSyncRegular />}
            appearance="subtle"
            disabled={busy}
            aria-label={t("Refresh status", "Aggiorna stato")}
            title={t("Refresh status", "Aggiorna stato")}
            onClick={() => read()}
          />
        </div>
      </SettingsRow>
      <SettingsRow
        label={t("Connection endpoint", "Indirizzo di connessione")}
        hint={t("Only on this computer", "Solo su questo computer")}
      >
        {connection(endpoint, t("Copy endpoint", "Copia indirizzo"))}
      </SettingsRow>
      <details>
        <summary>
          {t(
            "Advanced connection settings",
            "Impostazioni avanzate di connessione",
          )}
        </summary>
        <p className="settings-hint">MCP · {data.revisions.join(" / ")}</p>
        <p className="settings-hint">
          {t(
            "Disable the server before changing port. Use a different port from all client callbacks.",
            "Disabilita il server prima di cambiare porta. Usa una porta diversa da quelle dei callback dei client.",
          )}
        </p>
        <div className="mcp-line">
          <p className="settings-hint">
            {t("Listener and callback ports", "Porte di ascolto e callback")} ·{" "}
            {range}
          </p>
          <Field label={t("Port", "Porta")}>
            <Input
              type="number"
              min={1024}
              max={65535}
              value={port ?? String(settings.port)}
              disabled={busy || enabled}
              onChange={(_, d) => setPort(d.value)}
            />
          </Field>
          <Button
            disabled={
              busy ||
              enabled ||
              !port ||
              !Number.isInteger(+port) ||
              secondary !== (+port >= 28000 && +port <= 28999) ||
              +port < 1024 ||
              +port > 65535 ||
              +port === settings.port
            }
            onClick={() =>
              change("configure", {
                settings: { ...settings, port: Number(port) },
              })
            }
          >
            {t("Apply port", "Applica porta")}
          </Button>
        </div>
        <p className="settings-hint">
          {t(
            "Calls counted against the profile limit",
            "Chiamate conteggiate nel limite del profilo",
          )}{" "}
          · {data.calls} / 100000
        </p>
      </details>
      {data.calls >= 99000 && data.calls < 100000 && (
        <p role="alert">
          {t(
            "Calls remaining for this profile",
            "Chiamate residue per questo profilo",
          )}{" "}
          · {100000 - data.calls}
        </p>
      )}
      {data.calls >= 100000 && (
        <p role="alert">
          {t(
            "Profile limit reached. Stop the listener and retain the audit history for review.",
            "Limite del profilo raggiunto. Arresta il server e conserva lo storico per la verifica.",
          )}
        </p>
      )}
      <SettingsSection title={t("HTTPS certificate", "Certificato HTTPS")}>
        {data.damaged ? (
          <p role="alert">
            {t(
              "Unreadable certificate. Disable the server and recover the profile before connecting.",
              "Certificato illeggibile. Disabilita il server e ripristina il profilo prima di connetterti.",
            )}
          </p>
        ) : !cert ? (
          <div className="mcp-note">
            <p>
              {t(
                "Create a local certificate to enable the server. You decide which clients trust it.",
                "Crea un certificato locale per abilitare il server. Decidi tu quali client lo considerano attendibile.",
              )}
            </p>
            <Button appearance="primary" disabled={busy} onClick={replace}>
              {t("Create certificate", "Crea certificato")}
            </Button>
          </div>
        ) : (
          <>
            <div className="mcp-line">
              <span>
                {valid
                  ? t("Valid until", "Valido fino al")
                  : cert.expires <= Date.now()
                    ? t("Expired", "Scaduto")
                    : t(
                        "Invalid certificate or key",
                        "Certificato o chiave non validi",
                      )}{" "}
                · {date(cert.expires)}
              </span>
              <Button
                disabled={busy || !valid}
                icon={<ArrowDownloadRegular />}
                onClick={exportPem}
              >
                {t("Export public PEM", "Esporta PEM pubblico")}
              </Button>
            </div>
            {(!valid || cert.expires - Date.now() < 7 * 86400000) && (
              <p role="alert">
                {t(
                  "Disable the server, replace the certificate and verify trust again.",
                  "Disabilita il server, sostituisci il certificato e verifica di nuovo l’attendibilità.",
                )}
              </p>
            )}
            <details>
              <summary>
                {t(
                  "Fingerprint, trust and renewal",
                  "Impronta, attendibilità e rinnovo",
                )}
              </summary>
              <div className="mcp-stack">
                <strong>SHA-256</strong>
                {connection(
                  cert.fingerprint,
                  t("Copy fingerprint", "Copia impronta"),
                )}
                <p className="settings-hint">
                  {t(
                    "Compare the full fingerprint with the exported PEM. Trust only this public certificate in the intended client and consent browser. Keep TLS and hostname checks on. No system trust changes are made.",
                    "Confronta l’intera impronta con il PEM esportato. Autorizza solo questo certificato pubblico nel client e nel browser del consenso. Mantieni le verifiche TLS e del nome host. Nessuna modifica alla fiducia di sistema.",
                  )}
                </p>
                <Button
                  disabled={busy || enabled}
                  onClick={() =>
                    setConfirm({
                      title: t(
                        "Replace certificate",
                        "Sostituisci certificato",
                      ),
                      detail: t(
                        "Remove the old certificate from trusted clients. Verify the new fingerprint and authorize each client again.",
                        "Rimuovi il vecchio certificato dai client. Verifica la nuova impronta e autorizza di nuovo ciascun client.",
                      ),
                      run: replace,
                    })
                  }
                >
                  {t("Replace certificate", "Sostituisci certificato")}
                </Button>
                {enabled && (
                  <p className="settings-hint">
                    {t(
                      "Disable the server to replace its certificate.",
                      "Disabilita il server per sostituire il certificato.",
                    )}
                  </p>
                )}
              </div>
            </details>
          </>
        )}
      </SettingsSection>
      <SettingsSection title={t("Registered clients", "Client registrati")}>
        {!clients.length && (
          <p className="settings-hint">
            {t(
              "No clients registered. All access is denied.",
              "Nessun client registrato. Ogni accesso è negato.",
            )}
          </p>
        )}
        {clients.map((c) => (
          <article key={c.id} className="mcp-client">
            <div className="mcp-line">
              <strong>{c.name}</strong>
              <Badge appearance="outline">
                {c.mode === "bearer"
                  ? t("Bearer · read only", "Bearer · sola lettura")
                  : "DPoP"}
              </Badge>
              <span>
                {c.expires <= Date.now()
                  ? t("Expired", "Scaduto")
                  : c.accessUntil
                    ? t("Active", "Attivo")
                    : c.refreshUntil && c.refreshUntil > Date.now()
                      ? t("Refresh required", "Rinnovo richiesto")
                      : t("Consent required", "Consenso richiesto")}
              </span>
              <Button
                disabled={changing}
                onClick={() =>
                  setConfirm({
                    title: t("Revoke client", "Revoca client"),
                    detail: c.name + " · " + c.id,
                    run: () =>
                      change(
                        "revoke",
                        { id: c.id },
                        t("Client revoked", "Client revocato") + " · " + c.name,
                      ),
                  })
                }
              >
                {t("Revoke", "Revoca")}
              </Button>
            </div>
            <strong>{t("Public client ID", "ID client pubblico")}</strong>
            {connection(
              c.id,
              t("Copy client ID", "Copia ID client") + " · " + c.name,
            )}
            <details>
              <summary>
                {t("Permissions and expiry", "Permessi e scadenza")} ·{" "}
                {date(c.expires)}
              </summary>
              <div className="mcp-stack">
                <code>{c.redirect}</code>
                {c.mode !== "bearer" && (
                  <>
                    <span>
                      {t(
                        "DPoP public key thumbprint",
                        "Impronta chiave pubblica DPoP",
                      )}
                    </span>
                    <code>{c.thumb}</code>
                  </>
                )}
                {c.accessUntil && (
                  <span>
                    {t("Access until", "Accesso fino al")} ·{" "}
                    {date(c.accessUntil)}
                  </span>
                )}
                {c.refreshUntil && (
                  <span>
                    {t("Refresh until", "Rinnovo fino al")} ·{" "}
                    {date(c.refreshUntil)}
                  </span>
                )}
                {c.lastUsed && (
                  <span>
                    {t("Last request", "Ultima richiesta")} · {date(c.lastUsed)}
                  </span>
                )}
                {c.rights.map((r, i) => (
                  <div key={i}>
                    {describe(r, context)}
                    <p className="settings-hint">
                      {r.project} {r.assistant} {r.digest}
                    </p>
                  </div>
                ))}
                <p className="settings-hint">
                  {t(
                    "To change mode or permissions, revoke and register again.",
                    "Per cambiare modalità o permessi, revoca e registra di nuovo.",
                  )}
                </p>
              </div>
            </details>
          </article>
        ))}
        {editing && enabled && valid ? (
          <Enrollment
            key={cert.fingerprint + settings.port}
            fingerprint={cert.fingerprint}
            context={context}
            port={settings.port}
            busy={busy}
            close={() => setEditing(false)}
            register={(client) =>
              change(
                "register",
                { client },
                t(
                  "Client registered. Connect to request consent.",
                  "Client registrato. Connettiti per richiedere il consenso.",
                ),
              )
            }
          />
        ) : (
          <Button
            icon={<AddRegular />}
            disabled={busy || !enabled || !valid || clients.length >= 32}
            onClick={() => setEditing(true)}
          >
            {t("Add client", "Aggiungi client")}
          </Button>
        )}
      </SettingsSection>

      <dialog
        className="modal mcp-dialog"
        ref={dialog}
        aria-labelledby="mcp-confirm-title"
        onCancel={() => setConfirm(undefined)}
      >
        <h2 id="mcp-confirm-title">{confirm?.title}</h2>
        <p>{confirm?.detail}</p>
        <div className="mcp-line">
          <Button onClick={() => setConfirm(undefined)}>
            {t("Cancel", "Annulla")}
          </Button>
          <Button
            appearance="primary"
            onClick={() => {
              setConfirm(undefined);
              confirm?.run();
            }}
          >
            {t("Confirm", "Conferma")}
          </Button>
        </div>
      </dialog>
    </section>
  );
}
