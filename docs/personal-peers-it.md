# Collegare due istanze Personal

[English](personal-peers-en.md) · Anteprima di sviluppo 1.1.0-rc.9.1, non pubblicata. Usa solo dati di prova.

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

La CLI di sviluppo 0.3.0 controlla il ciclo di vita, senza concedere permessi. La 0.2.5 pubblicata non offre questi comandi. Chiudi il desktop del profilo prima dell’avvio headless. Usa l’eseguibile di prova, con `--instance primary` o `--instance secondary`. Vedi gli [esempi](personal-peers-en.md#lifecycle).
