# Collegare due istanze Personal

[English](personal-peers-en.md) · Guida sperimentale 1.1.0-rc.9.5 per dati di prova. Collegamento tra installazioni, consenso umano e finestre simultanee restano da verificare. La procedura richiede i controlli attivi di entrambi i proprietari. Una destinazione headless non può approvare nuove richieste. Se manca un controllo, fermati.

## Scegli il profilo

Per una sola istanza mantieni la principale. La secondaria richiede una seconda installazione con il proprio avvio. In **Impostazioni → Server MCP** verifica il profilo e la porta. Non condividere cartelle di profilo. Le istanze sotto lo stesso account restano accessibili a chi controlla quell’account.

## Leggi un progetto da A su B

1. **B, destinazione.** Crea un progetto di prova. In Server MCP scegli **Crea certificato**, esporta il PEM pubblico e apri **Impronta, attendibilità e rinnovo**. Abilita il server e premi **Avvia**.
2. **A, origine.** Apri **Collega un’altra istanza Personal**. Seleziona il PEM. Controlla istanza, indirizzo e tutti i 32 byte dell’impronta confrontandoli con B. Se differiscono, fermati. Solo dopo il confronto conferma e scegli **Autorizza questa istanza**. Il server di A può restare spento.
3. **A.** Esporta la richiesta pubblica. **B.** Scegli **Aggiungi client**, importa il JSON e confronta callback e impronta DPoP con i dati pubblici mostrati da A. Il file precompila una bozza. Puoi anche inserire i dati a mano usando DPoP. Seleziona il progetto, una scadenza breve e solo `projects.read`. Premi **Aggiungi permesso**, poi **Registra client**.
4. **B.** Copia l’**ID client pubblico** sotto il nome del client. **A.** Incolla l’ID, verifica i permessi e scegli **Richiedi consenso**. **B.** Controlla la richiesta in arrivo, il progetto e le risorse. Rifiuta ogni richiesta inattesa. Se tutto coincide, approva entro un minuto.
5. **A.** Nel progetto locale apri **Configurazione → MCP → Operazioni Personal remote**. Scegli **Cerca operazioni autorizzate**. Con le regole locali appropriate esegui `projects.list`, poi scegli `projects.read` e seleziona il progetto restituito. Approva ciascuna operazione prima di inviarla. Dopo un esito incerto controlla la destinazione prima di ripetere una modifica.
6. Per l’altra direzione scambia A e B e ripeti tutti i passaggi. I consensi sono indipendenti. Non trasferire token, chiavi o file del profilo.

## Recupero e CLI

Le porte predefinite sono 8976 e 28976. Se una porta è occupata, identifica il processo. Cambia la porta del server solo da disabilitato. Nelle porte avanzate dell’origine scegli due porte diverse nell’intervallo della destinazione. Per la secondaria usa 28000–28999, per la principale 1024–27999 oppure 29000–65535.

**Arresta** ferma il server. Disabilitarlo invalida anche i consensi. Se compare **Arresto incompleto**, usa **Riprova arresto**. **Rinnova e verifica** controlla un consenso salvato. **Revoca consenso** termina il consenso remoto. **Rimuovi fiducia locale** cancella solo la relazione locale. Revoca il client anche sulla destinazione. Dopo la sostituzione del certificato verifica di nuovo l’impronta e registra un nuovo client.

La CLI 0.3.1 verificata per la tua piattaforma controlla il ciclo di vita, senza concedere permessi. La 0.2.5 pubblicata non offre questi comandi. Chiudi il desktop del profilo prima dell’avvio headless. Usa l’eseguibile di prova, con `--instance primary` o `--instance secondary`. Vedi gli [esempi](personal-peers-en.md#lifecycle).

## Ritirare definitivamente una sola installazione

Solo per nuove installazioni RC9.5 con registro di ritiro. Sono ammesse la primaria e la secondaria dirette e la primaria Ubuntu gestita dalla CLI. Il ritiro disabilita definitivamente l’installazione e mantiene occupato lo slot. Software, dati del profilo, backup, cronologia e ricevute restano al loro posto. Verifica prima il backup. Evita di copiare profili tra slot.

1. Con l’account di installazione identifica A e l’istanza B da conservare. Confronta gli UUID con la ricevuta originale e il campo `binding.id` di `.siaas-personal-1.1.0-rc.9.5/current.json` o `.siaas-personal-1.1.0-rc.9.5-secondary/current.json` nella cartella personale. Controlla le attività in corso e verifica gli esiti incerti a destinazione senza ripeterli. Nega le richieste in sospeso. Autorizza esplicitamente l’arresto di A, ferma il suo listener e chiudi A oppure usa il comando CLI autenticato indicato sopra con lo slot esplicito di A. Attendi la chiusura. B rimane sotto il controllo del suo proprietario.
2. Dalla cartella dei sorgenti Personal verificati della stessa versione usa Node 24.24.0 senza variabili di ambiente che ridefiniscano installazione o profilo. Sostituisci SLOT con `primary` o `secondary` e UUID con l’ID esatto di A. Esegui solo il primo comando. Verifica attivazione, identità, registrazioni interessate, perdita delle autorizzazioni di A e modifiche alla fiducia. Solo se approvi tutti gli effetti, sostituisci DIGEST con il valore di `confirmation` e lancia il secondo comando.

```sh
node scripts/source-manager.mjs retire 1.1.0-rc.9.5 SLOT UUID
node scripts/source-manager.mjs retire 1.1.0-rc.9.5 SLOT UUID --confirm DIGEST
```

3. Alla fase `disabled` A ha rimosso le registrazioni B → A indicate. Il proprietario di B deve revocare autonomamente ogni client A → B elencato nelle impostazioni del server MCP di B e, se indicato, rimuovere la fiducia locale di B in A. Mantieni B disponibile con certificato e listener originali per la verifica in uscita. Il gestore non avvia B e non ne cambia le impostazioni. Ripeti il comando con la stessa conferma per completare il ritiro.
4. Solo `retired` indica il completamento. Il codice 2 indica un ritiro sospeso. Dopo un’interruzione controlla lo stato con il primo comando e riprendi con la conferma originale. Il codice 1 indica un errore di verifica o manutenzione. Conserva entrambe le installazioni e richiedi una verifica se identità, certificato o prove di revoca sono incerti. Evita di rimuovere blocchi, ripristinare attivazioni, usare la disinstallazione generica o cancellare cartelle.
5. Mantieni attiva l’istanza B con il suo proprietario fino al completamento, anche nel solo verso B → A. Il comando confermato con codice 2 indica la causa in `pending`. Per `registration`, controlla gli ID **attuali** in `revokeInDestinationSettings`, inclusi i nuovi ID associati alla stessa chiave. Il proprietario di B deve verificarli e revocarli esplicitamente. Per `destination-trust`, apri lo stato della connessione su B e ripeti la rimozione confermata se la fiducia è ancora presente. Un archivio occupato può lasciarla intatta. Dopo un’interruzione, aprire lo stato completa una rimozione già autorizzata. Riprendi il ritiro con la conferma originale anche se il launcher è assente. Fermati se proprietario o chiave non corrispondono.
