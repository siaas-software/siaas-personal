# Fonti dell’assistente

Ogni assistente può usare **documenti locali indicizzati e siti configurati esplicitamente**, anche con modelli per chat standard. Non esiste più un selettore di modalità di ricerca esclusive. Recupero e consultazione standard non richiedono servizi aggiuntivi.

## Percorso standard delle fonti

1. Recupera i documenti locali indicizzati pertinenti. Se gli embedding non sono disponibili o non trovano corrispondenze, usa un recupero lessicale deterministico limitato all’assistente.
2. Rimuove le parole comuni inglesi/italiane dalla domanda attuale e misura la copertura dei termini significativi nei passaggi. Se almeno l’80% dei termini è presente e non servono informazioni attuali/dai siti, evita richieste web. È una regola di instradamento, **non** una verifica della correttezza o completezza semantica.
3. Altrimenti legge solo siti configurati e autorizzati, rispettando ambito Pagina/Sezione, budget pagine, dimensioni, redirect, timeout e protezioni delle reti private. Saluti e richieste solo documenti non consultano siti o motori. Non invia domanda o documenti ai siti: esegue GET limitate agli URL configurati e ai collegamenti diretti consentiti.
4. La risposta usa le fonti numerate disponibili ed esplicita avvisi e informazioni mancanti. Gli errori conservano citazioni già raccolte e conversazioni.

Il recupero locale può non trovare passaggi pertinenti. Domande ampie possono attivare la consultazione dei siti anche se i documenti contengono una risposta. Il percorso standard non avvia mai ricerche Internet arbitrarie.

## Pannello ricerca dell’assistente

URL dei siti, ambito Pagina/Sezione, pagine massime e timeout sono sempre disponibili. **Pagina** legge l’URL configurato. **Sezione** segue anche collegamenti diretti sotto la stessa origine e percorso, con un solo livello.

Le **fonti di conoscenza** sono importazioni persistenti salvate e indicizzate per l’assistente. I **siti configurati** vengono consultati su richiesta e non importati automaticamente nella sezione Knowledge. Le citazioni della conversazione possono conservare le evidenze usate; le copie di siti importate restano separatamente utilizzabili offline dopo l’indicizzazione.
