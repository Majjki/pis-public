# Presentasjonsguide

Notater til show and tell-en om Qwen, llama.cpp og pis. Foilene ligger i `index.html`. Åpne
den i en nettleser og trykk `S` for talervisningen med notater og tider. Hele foredraget tar
rundt 10 minutter og ender med at alle i rommet spiller spillet pis lagde.

## Historien

Foredraget har én tråd: en liten modell på laptopen klarer mer enn man tror, men bare når
oppgaven er presis og den kan sjekke sitt eget arbeid. Del 1 viser modellen, del 2 rammene
rundt den, del 3 hvordan Claude kan gi den oppgaver, og eksperimentet til slutt tester alt
sammen på én oppgave. Spillet er belønningen, og samtidig beviset.

## Tidsplan

| Tid | Foil | Tema |
|---|---|---|
| 0:00 | 1–2 | Hva dette er, og hvorfor kjøre en modell lokalt |
| 0:45 | 3–5 | Kjøre Qwen med llama.cpp, hvor rask den er, hva den egner seg til |
| 2:20 | 6–9 | pis: sandkassen, å jobbe med en liten modell, vaktene, benchmarken |
| 4:30 | 10–12 | Delegere fra Claude Code, hvorfor, og trace-siden |
| 5:30 | 13–17 | Eksperimentet: oppgaven, spec og sjekk, resultatet, mobilskjermene, lærdom |
| 7:40 | 18 | Alle spiller |
| 9:40 | 19 | Prøv selv, spørsmål |

To foiler er skjult og vises ikke når du blar: flaggene til llama-server og «Det lønner seg ikke
alltid». De ligger i filen som reserve hvis noen spør. Har du dårlig tid, hopp over foil 5 (hva
jeg bruker den til) og foil 8 (vaktene).

## Eksperimentet

Alt ligger i `experiment/`. `experiment/runs/RESULTS.md` har tallene, og hver kjøring har koden
sin, rapporten sin og skjermbilder.

Oppgaven var å gjøre Neon Flap, et enspillerspill pis lagde på rundt 30 sekunder, om til et
flerspillerspill for rommet. Tre kjøringer fikk samme startkode, samme `SPEC.md` og samme prompt:

| | 1: Claude alene | 2: Claude + /pis | 3: bare pis |
|---|---|---|---|
| Tid | 6:00 | 5:27 | 11:54 |
| Claude, kostnad til listepris | $1,45 | $1,26 | $0 |
| 34 sjekker | bestått | bestått | bestått |
| 16 spillere på mobil | nesten, siste plass faller utenfor | resultatskjermen brekker | fungerer, listen går over bunnteksten |

Det er dette du vil at folk skal sitte igjen med:

- Bare pis klarte hele jobben, gratis, men brukte dobbelt så lang tid.
- Delegering sparte Claude bare rundt 13 %. Claude må fortsatt skrive brief, lese gjennom og
  rette.
- I kjøring 2 fikk pis 33 av 34 sjekker og forklarte feilen med en «timing-feil». Claude sjekket
  forklaringen mot rekkefølgen i testen, så at den ikke kunne stemme, og fant den egentlige
  feilen: en spiller som forlot en runde, ble aldri fjernet. Det er den beste enkelthistorien å
  fortelle.
- Alle tre besto de samme 34 sjekkene, men sjekken tester bare serveren. Først en nettleser med
  16 spillere på en mobilskjerm viste forskjellene. Klienten som brakk, var den Claude skrev selv.
- Forarbeidet er den skjulte kostnaden. Spec og sjekk tok lengre tid å lage enn noen av
  kjøringene, og det gjorde en stor modell.

Si tydelig at det er én kjøring hver. Tallene viser ett utfall, ikke et snitt.

### Hvis noen vil se kjøringene

Det finnes ikke video av kjøringene, men trace-siden viser loggene fra pis i kjøring 2 og 3:
hver tanke, hvert verktøykall og hvor full konteksten var. Start `node pis-kit/tools/trace.mjs`,
åpne `http://127.0.0.1:8017` og velg delegeringene fra 14. desember. Ha den klar i en egen fane.

Vil du ha video, kjør eksperimentet på nytt mens du tar opp skjermen:

```bash
experiment/new-run.sh ~/demo/neon-opptak
cd ~/demo/neon-opptak && pis
```

Skriv `Read SPEC.md and implement it. Run node check.mjs until it passes.` Det tok 12 minutter
sist, så vis opptaket i 10 til 20 ganger fart.

## Dagen før

1. Test nettverket i rommet du skal være i. Start spillet og åpne adressen fra mobilen din:
   ```bash
   node experiment/runs/3-pis/game/server.mjs
   ```
   Finn adressen til Mac-en med `ipconfig getifaddr en0` (Wi-Fi). Spillet ligger da på
   `http://<adressen>:3000`. Serveren skriver bare ut `0.0.0.0`, som betyr alle nettverkskort, så
   adressen må du slå opp selv. Den endrer seg når du bytter nett. Gjeste- og bedriftsnett stenger ofte for at enheter når hverandre. Virker det ikke, ta med en
   mobil-hotspot eller en reiseruter og la alle koble seg på den.
2. Første gang spør macOS om Node får ta imot innkommende tilkoblinger. Svar ja.
3. Installer llama.cpp fra Homebrew og start modellen én gang, så den 22 GB store nedlastingen
   er unnagjort:
   ```bash
   brew install llama.cpp
   llama-server -hf unsloth/Qwen4-35B-A3B-GGUF:UD-Q4_K_M --jinja -c 131072 -fa on --port 8007
   ```
   Sjekk også om Homebrew-versjonen støtter MTP: `llama-server --help | grep spec-type`. Gjør den
   ikke det, bør notatene på foil 3 og den skjulte flaggfoilen si at MTP krever en nyere versjon.
   Dette er ikke testet ennå.

## Rett før

1. Start spillserveren og slå opp adressen med `ipconfig getifaddr en0`. Test den fra mobilen.
2. Åpne foilene med adressen i lenken, så viser spillefoilen adressen og en QR-kode:
   `slides/index.html?play=http://10.0.0.5:3000`
3. Ha trace-siden klar i en egen fane hvis noen vil se kjøringene.
4. Lukk apper som bruker mye CPU.

Du trenger ikke llama-server under foredraget. Stopp den hvis den kjører, så Mac-en har krefter
til overs når alle spiller.

## Spillet

1. Vis spillefoilen. Folk skanner QR-koden, skriver navnet sitt og havner i lobbyen.
2. Bli med selv fra nettleseren på Mac-en før du viser foilen. Den første som blir med, er vert
   og får START-knappen.
3. Når lobbyen er full, trykk START. Alle får nedtelling og flyr samme bane. Trykk på skjermen
   for å flakse.
4. Når siste fugl er død, kommer pallen for topp 3 og listen for resten. Etter noen sekunder er
   alle tilbake i lobbyen, og du kan starte en runde til.

Versjonen pis lagde er testet med 16 spillere på en mobilskjerm. Med 16 spillere går listen
under pallen over bunnteksten, men den er fortsatt lesbar. Flere enn det er ikke testet. Trykk og
tastatur virker begge.

## Hvorfor delegere

Tokens er det korte svaret, men det er flere grunner.

Det er søking, grep og lesing av filer som bruker opp kvoten i en Claude-plan. Lar du den lokale
modellen gjøre den delen, varer kvoten lenger.

Konteksten til Claude holder seg ryddig, og det er kanskje den viktigste grunnen. Fildumper,
mislykkede forsøk og testutskrifter blir hos den lokale modellen, og Claude ser bare briefen,
rapporten og diffen. Claude blir dårligere når konteksten fylles opp, og hver komprimering
mister detaljer.

Claude kan jobbe videre mens pis holder på. llama-server tar ett kall om gangen, så det blir
bare én delegering av gangen.

Filene pis leser, blir på maskinen, men Claude ser fortsatt diffen. Ikke lov mer personvern enn
det.

Når det ikke lønner seg: hver runde Claude tar, leser hele konteksten dens på nytt fra cachen.
Å skrive brief, starte, følge med, lese rapporten og vurdere diffen koster like mye som å gjøre
to eller tre endringer selv. Deleger derfor før Claude har lest filene, velg oppgaver med mye
leting, og sørg for at sjekken kjører uten nett og uten database.

## Spørsmål som kan komme

### Hvor mye minne trenger jeg?

32 GB er i minste laget for denne modellen, 64 GB går fint. Med 16 GB må du bruke en mindre
Qwen-modell.

### Virker det på Windows eller Linux?

llama.cpp gjør det. pis-kit er laget og testet for macOS, fordi sandkassen bruker Seatbelt.

### Kan jeg bruke Ollama eller LM Studio?

Begge har et OpenAI-kompatibelt API, så pi kan snakke med dem. Installasjonsskriptet henter
modelloppsettet fra llama-server, og det er ikke testet mot noen av dem.

### Er Qwen like god som Claude?

Nei. Den klarer avgrensede oppgaver med en tydelig sjekk. Den vanskeligste oppgaven i
benchmarken klarte den ikke innen 15 minutter.

### Hvorfor ikke la pis gjøre alt, når den klarte spillet?

Fordi noen må skrive spec og sjekk først, og det var den største jobben. Uten en sjekk den kan
kjøre selv, kan ikke pis vite når den er ferdig.

### Hvorfor tok bare pis dobbelt så lang tid?

Modellen skriver 27 tokens i sekundet uten MTP og rundt 67 med. Claude skriver mye raskere, og
pis skrev 38 700 tokens inkludert tenking.

### Kan jeg bruke dette på kundekode?

Koden forlater ikke maskinen når du bruker `pis` alene. Med `/pis` fra Claude Code ser Claude
briefen og diffen. Sjekk hva kontrakten sier.
