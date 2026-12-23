# Plan 1.4 t/m 2.0 — startpagina, stagedagen, kalender, reizen en wereldkaart

Werkafspraak: elke stap apart committen zodra hij af en getest is, en het vinkje hier zetten.
Een nieuwe sessie gaat verder bij het eerste open vinkje. Niet pushen of uitbrengen en het
versienummer niet verhogen zonder dat de gebruiker erom vraagt.

## Besluiten (22 december 2026)
- **Indeling:** tabbladen Start, Papieren, Reizen en Loopbaan. De app opent op Start.
- **Stijl:** "scheepsbrug" (gekozen uit drie ontwerpen): altijd donker, zoals een ECDIS-scherm 's
  nachts, met grote aflezingen, lettertype Barlow en een roze koerslijn als enige felle kleur.
  Ontwerp: https://claude.ai/artifact/9HPh527x5GEhxehGj4Cito (artboard A). Het schild blijft.
- **Stagedagen:** doel in dagen, standaard 150 en aan te passen. Meerdere periodes tellen samen;
  per periode kies je of die meetelt. Aan- en afmonsterdag tellen allebei mee.
- **Stageperiode** (op verzoek, na 1.4.0): begin- en einddatum van de stage, beide inbegrepen. Is die
  ingevuld, dan telt alle vaartijd daarbinnen mee, op elk schip, en doet het vinkje per periode niet
  meer mee. Zonder stageperiode blijft het vinkje gelden.
- **Afmonsteren:** de app rekent de vroegste datum uit waarop het doel gehaald is. Daarnaast is er
  een geplande datum in te vullen, los van de echte afmonsterdatum.
- **Kalender:** maand- en jaarweergave.
- **Reizen:** een overtocht van haven naar haven, bij een schip. Optioneel: tijden, afstand in
  zeemijl, lading en notities. De port stay volgt vanzelf uit aankomst en volgend vertrek.
- **Wereldkaart:** alles grijs, met een cirkel satellietbeeld rond elke bezochte haven. Drie
  hoogtes: wereld, continent en haven. Wereld en continent werken altijd offline.
- **Geen goed beeld van dichtbij:** dan een getekende kaart, in de stijl van de kaartweergave van
  Google Maps. Een bezochte haven licht dus altijd op, met satellietbeeld of met de getekende kaart.
- **Havens:** kiezen uit een ingebouwde lijst; een onbekende haven kan als vrije tekst en staat dan
  niet op de kaart.
- **Havenfoto:** scherpe foto, pas opgehaald na een klik en daarna lokaal bewaard.
- **Schip:** lengte en breedte per schip. In de haven een grijze vorm op schaal met een punt als
  boeg, te verslepen en te draaien. Meerdere ligplaatsen per havenbezoek (verhalen).
- **Extra's:** "wat als ik later afmonster?", statistieken en een stageoverzicht als PDF. Geen losse
  waarschuwing voor papieren die aan boord verlopen; dat is te zien in "wat als".

## 1.4 — stijl, startpagina, stagedagen, kalender
- [x] Drie ontwerpen van de startpagina; de gebruiker kiest.
- [x] Gekozen stijl in `theme.css` en `app.css`, op alle pagina's.
- [x] Migratie: meetellen voor stage en geplande afmonsterdatum per periode; doel als instelling.
- [x] Rekenwerk (getest): stagedagen, vroegste afmonsterdatum, stand op een gekozen datum.
- [x] Startpagina: aflezing van de stagedagen, schip, papieren die bijna verlopen.
- [x] Kalender met maand- en jaarweergave.
- [x] "Wat als ik later afmonster?" met stagedagen en verlopen papieren op die datum.
- [x] Export en import uitbreiden; oudere exports blijven importeerbaar.
- [x] Teksten in zes talen, alle controles.

Toevoegen is geen tabblad meer maar een knop rechtsboven; hij wipt nog steeds bij een half ingevuld
formulier. Het tabblad Reizen komt in 1.5.

## 1.5 — reizen en wereldkaart
- [x] Stageperiode instellen onder Loopbaan; alle schepen daarbinnen tellen samen, met dagen per schip.
- [x] Schepenlijst, gevuld vanuit de bestaande periodes; in een periode kies je het schip uit de lijst.
- [x] Havenlijst met ligging: 3884 havens: 3808 uit de World Port Index (NGA Pub. 150, uitgave
      november 2026, Amerikaanse overheid, vrij van auteursrecht) en 76 uit Wikidata (CC0). Vernieuwen met `scripts/build-ports.py`.
      Zoeken op naam, andere naam, land en UN/LOCODE is klaar; het keuzeveld komt bij de overtochten.
- [x] Overtochten invoeren en bewerken; port stays afleiden (getest); ook in de kalender. Een haven
      wordt bewaard met nummer én naam, omdat havens een nummer of code kunnen delen. Klopt de
      vertrekhaven niet met de vorige aankomst, dan meldt de app dat er een reis ontbreekt.
- [x] Grijze, draaibare wereldbol met satellietcirkels op wereld- en continenthoogte, onder Reizen →
      Wereldbol (wens van 22 december 2026: een bol, geen platte kaart).
      Land en meren uit Natural Earth 1:50m (publiek domein); satellietbeeld uit NASA Blue Marble,
      2 km per pixel (vermelding "NASA Earth Observatory" staat in beeld). Alles offline; de app
      groeit er ongeveer 8 MB door. Vernieuwen met `scripts/build-map.py`. Ontbreekt een
      satelliettegel, dan licht de haven op als getekende kaart.
- [x] Statistieken onder Reizen → Statistieken: havens, landen, zeemijlen, dagen op zee en in de
      haven, langste overtocht. Alleen wat al gevaren is; reizen zonder afstand worden gemeld.
- [x] Export en import, teksten in zes talen, alle controles. Op 22 december 2026 getest met een losse
      testversie (eigen app-naam en thuismap): gegevens van de echte 1.4.0 gaan goed over, en
      exportbestanden van 1.4 en 1.5 komen compleet terug. Gevonden en hersteld: de migratie van de
      schepenlijst mislukte op de SQLite in de app (3.46; de TypeScript-tests draaien op een nieuwere).
      Daarom test `cargo test` de migraties nu met dezelfde SQLite als de app. Mislukt een migratie
      toch, dan toont de app een melding in plaats van stil door te gaan.
- [x] Uitgebracht als 1.5.0 op 22 december 2026.
- [x] Na 1.5.0, op verzoek: een verblijf in de haven invullen (droogdok) en 0 zeemijl. Een verblijf
      wordt bewaard als reis van 0 zeemijl naar dezelfde haven, dus zonder migratie, en telt als
      haventijd. Uitgebracht als 1.5.1 op 22 december 2026.

## Reizen uit tekst (op verzoek, na 1.5.1)
Notities of een stuk scheepsjournaal plakken; de app haalt er overtochten en verblijven uit. Alles
gebeurt op de computer zelf, met vaste regels. Er wordt niets opgeslagen voordat de gebruiker de
voorstellen heeft gezien en goedgekeurd. Bij twijfel (jaar, haven met dezelfde naam) staat een
voorstel uit; ontbreekt er iets, dan moet het eerst worden aangevuld.
- [x] Tekst lezen: havens, datums, tijden, duur en afstand, in zes talen (`voyageText.ts`), met tests.
- [x] Venster "Uit tekst": voorstellen tonen, aanpassen en goedkeuren.
- [x] Teksten in zes talen, alle controles.
- [x] Uitgebracht als 1.5.2 op 22 december 2026.

## 1.6 — haven van dichtbij
- [x] Definitieve keuze van de bronnen, door de gebruiker goedgekeurd op 22 december 2026. Alle drie
      zonder kosten of sleutel:
      - **Getekende kaart:** OpenFreeMap (gegevens van OpenStreetMap). Bewaren mag tot 3000 tegels en
        50 MB per keer, met hooguit 4 aanvragen tegelijk en een eigen User-Agent. Vermelding:
        "OpenFreeMap © OpenMapTiles Data from OpenStreetMap". Wie het inbouwt moet 18 zijn; dat geldt
        niet voor gebruikers. OpenFreeMap logt normaal geen IP-adres en geen opgevraagde haven; bij
        een fout kan dat wel, hooguit 7 dagen.
      - **Foto in Nederland:** PDOK-luchtfoto, 5 tot 8 cm (CC BY 4.0). Over de grens leeg. PDOK
        bewaart IP-adres en aanvraag. Vermelding: "Naamsvermelding verplicht, Beeldmateriaal.nl"
        (metadata van de maker in het Nationaal Georegister, ook die van de jaargang 2026).
      - **Foto elders:** EOxCloudless 2016, 10 m per pixel (CC BY 4.0; latere jaren niet, die zijn
        niet-commercieel). Vermelding: "EOxCloudless https://cloudless.eox.at by EOX IT Services GmbH
        (Contains modified Copernicus Sentinel data 2016 & 2017)". Van dichtbij wazig. EOX raadt aan de
        tegels op het apparaat te bewaren en aanvragen te spreiden; een vaste limiet is er niet. EOX
        bewaart IP-adres en aanvraag, meestal korter dan een jaar.
      - Niet: Esri, Google en tile.openstreetmap.org (daar is bewaren verboden).
- **Voorwaarde van de gebruiker:** de app haalt nooit vanzelf iets op, ook niet als je op een haven
  klikt. Alleen de knop rechtsboven op de wereldbol downloadt de detailkaart. Daarna staat die op de
  computer en werkt hij zonder internet.
- [x] Getekende kaart waar het satellietbeeld te grof wordt. Kies een haven en klik rechtsboven op
      "Detailkaart downloaden"; daarna heet die knop "Van dichtbij bekijken". Inzoomen kan tot 1 m
      per pixel. Zonder
      detailkaart zoomt de bol niet verder in dan het satellietbeeld, zoals voorheen.
      Per haven ongeveer 2 tot 25 MB, in de map `port-maps` naast de database. De kaarten zitten niet
      in de export: op een andere computer download je ze opnieuw. Ophalen en bewaren:
      `src-tauri/src/port_map.rs`; tegels en ligging: `portMap.ts`; tekenen: `drawPortMap.ts`.
      Op 22 december 2026 getest in de voorbeeldweergave en in een losse testversie van de app.
- [x] Rivierhavens erbij, op verzoek: 28 havens aan de Rijn, Trent, Ouse, Maas en Waal, zoals Duisburg,
      Stürzelberg, Köln, Basel en Flixborough (Wikidata). De lijst telt nu 3912 havens.
      `scripts/build-ports.py` werkt ook zonder de World Port Index, voor alleen extra havens.
- [x] Europese havens aangevuld, op verzoek (23 december 2026, na 1.6.1): 585 erbij, zoals Erith, Kinsale en
      Lindø (Wikidata), en 109 havens ook onder hun huidige naam (`scripts/extra-names.csv`). De lijst telt nu
      4497 havens. Bij gelijke namen gaat de Europese haven voor.
- [x] De lichte cirkel rond een bezochte haven is half zo groot, op verzoek.
- [x] Op verzoek: de detailkaart is een strook van hooguit 4 km langs het havenwater, geen cirkel meer.
      De app volgt het water van kade naar kade: Rotterdam loopt zo van Ridderkerk tot de Maasvlakte.
      Verder dan 10 km van de haven tellen alleen kades richting zee of aan breed water mee. De
      gebouwen staan er tot 2 km van het havenwater op, bij een heel grote haven alleen in het deel
      het dichtst bij het havenpunt.
- [x] Op verzoek, als extra keuze: "Met vaarweg naar zee". Die zoekt de weg naar open zee (rondom 12 km
      geen land) en neemt het hele water mee, zoals de Humber bij Goole. Kan ook later nog bij een
      kaart die er al is. Het zoeken: `harbourWater.ts`, op de grove tegels (zoom 12).
- [x] Voorwaarde van de gebruiker: eerst zien, dan downloaden. Een klik op een van beide knoppen toont
      het gebied als witte strook op de bol, met in een witte balk de oppervlakte en de geschatte
      bestandsgrootte. Pas na "Downloaden" wordt de kaart opgehaald en bewaard; "Annuleren" bewaart
      niets. Voor het opzoeken zijn al wat grove tegels nodig (meestal 1 tot 4 MB). De schatting zat
      bij zes havens binnen ongeveer 2 MB van het echte bestand (`estimateBytes` in `portMap.ts`).
- [x] Verbeteringen, op verzoek (22 december 2026): kost het zoeken meer dan 5 MB (Duisburg met de
      vaarweg), dan vraagt de app eerst of hij verder mag; een knop "Stoppen" tijdens zoeken en
      downloaden; en bij Instellingen → Gegevens een lijst van de kaarten, met grootte en een knop
      om ze te verwijderen. Annuleren, stoppen, de vraag bij 5 MB, bewaren en verwijderen zijn getest
      in een losse testversie van de Mac-app. Op Windows is de detailkaart nog niet getest.
- [x] Foto ophalen na een klik en lokaal bewaren. De knop "Foto downloaden" komt er zodra de haven een
      detailkaart heeft, want die weet waar het water en de kades zijn. Eerst de witte strook met
      oppervlakte en grootte, dan pas downloaden; met annuleren, stoppen en verwijderen bij
      Instellingen → Gegevens. "Kaart tonen" en "Foto tonen" wisselen. De foto ligt over de kaart: waar
      PDOK leeg is (over de grens en op zee) blijft de kaart zichtbaar.
      - Keuze van de gebruiker: scherp, hooguit 60 MB. PDOK gaat tot 1 km van het havenwater, met de
        scherpste tegels (ongeveer 40 cm per pixel) alleen langs oevers en kades. Past een heel grote
        haven niet, dan blijft het deel ver van het havenpunt grover. EOX gaat tot 4 km.
      - Met de vaarweg naar zee is een vinkje in de witte balk, als de kaart die vaarweg ook heeft.
      - Gemeten: Harlingen 10 MB, Terneuzen 40 MB, Goole met de hele Humber 6 MB. De schatting komt
        uit een steekproef van ongeveer 1 MB en zat bij twee havens binnen 3%.
      - Inzoomen kan nu tot 20 cm per pixel. Bestanden in `port-photos`; ook niet in de export.
      - Na een test door de gebruiker: het satellietbeeld (EOX) werd van dichtbij een wazige vlek over de
        scherpe detailkaart. Onder 5 m per pixel gaat het nu over in de detailkaart, onder 3 m is het
        weg (`photoStrength`). "Foto tonen" zoomt dan uit tot de foto scherp is, en de witte balk
        vertelt het voor het downloaden. De luchtfoto van PDOK blijft van dichtbij gewoon staan.
      - Tegels kiezen: `portPhoto.ts`; tekenen: `drawPortPhoto.ts` en `photoTiles.ts`; ophalen:
        `port_map.rs`. Getest in een losse testversie van de Mac-app, niet op Windows.
- [x] Afmetingen per schip; schip op schaal plaatsen, draaien en verhalen (migratie 0007).
      Lengte en breedte staan bij Loopbaan → Schepen; ontbreken ze, dan vraagt de app ze bij het plaatsen.
      Klik op de wereldbol op een haven met een detailkaart, kies een bezoek en dan "Schip plaatsen".
      Slepen verplaatst het schip, het rondje voor de boeg draait het; dat kan ook met de pijltjestoetsen
      en met graden. Keuze van de gebruiker: datum, en als het kan tijd en naam van de ligplaats.
      "Verhalen" maakt een volgende ligplaats binnen hetzelfde bezoek; die krijgen nummers en een
      stippellijn. Een ligplaats hoort bij schip, haven en datum. Verschuift een reis later, dan gaat hij
      mee met het dichtstbijzijnde bezoek. Rekenwerk: `berths.ts`; tekenen: `Ships.tsx`.
- [x] Op verzoek (22 december 2026): op de wereldbol een lijn per reis, over het water, langs de route
      die je zelf aangeeft. Met pijltjes op 35% en 70% in de vaarrichting en een knop die de lijnen
      aan- en uitzet. Op de detailkaart staan geen lijnen.
      - **Kiezen:** in het reisvenster en op de wereldbol (klik op een lijn), op een kaartje met hooguit
        vijf voorstellen. Klopt er geen, dan klik je een punt aan waar je langs voer. Dezelfde reis nog
        eens: je vorige keuze staat al ingevuld. Na een keuze op de bol vraagt de app of die ook geldt
        voor de andere reizen tussen die havens zonder route.
      - **Nog niet gekozen:** twee stippellijnen als er een tweede weg is die hooguit 10% langer is, en
        anders de kortste als gewone lijn.
      - **Vaker gevaren:** één lijn, dikker per reis. Heen en terug liggen naast elkaar.
      - **Onderweg:** een lichtere lijn, met een scheepje dat van de vertrekhaven naar de geschatte
        positie vaart: tijd sinds vertrek keer de snelheid op eerdere reizen van dat schip, of 10 knopen.
      - **Afstand:** een schatting met ± tot je zelf een afstand invult; die telt nergens mee.
      - De route staat als JSON bij de reis (migratie 8, `voyageRoute.ts`) en gaat mee in de export
        (formaat 7). Een oudere versie van de app kan zo'n export niet lezen.
      - De app rekent alles zelf uit, zonder internet: `seaRoute.ts` in een worker, op cellen van
        ongeveer 6 km (Noordzee) uit de kustlijn van de wereldbol. Kort Europees tot 0,2 seconde, de
        halve wereld een paar seconden. Kanalen en rivieren staan met de hand in `waterways.ts`; de
        noordelijke ijsroutes zijn dicht. Niet om op te varen.
- [x] Stageoverzicht als PDF, onder Loopbaan → Vaartijd ("Stageoverzicht (PDF)", zodra er stagedagen zijn).
      Keuze van de gebruiker: altijd naam, stageperiode, doel en behaalde dagen, vaartijd per schip, de
      lijst van reizen en de totalen. Met een vinkje erbij: vakken voor handtekeningen, en lading en
      notities bij de reizen (met de waarschuwing dat de ontvanger die kan lezen).
      Alleen reizen tijdens vaartijd die voor de stage telt. Een reis die deels buiten de stageperiode valt
      staat er helemaal op, met een regel erbij; de dagen op zee en in de haven tellen alleen binnen de
      periode. Rekenwerk: `internshipReport.ts`; opmaak: `internshipPdf.ts` en `pdfPage.ts`.
- [x] Export en import, teksten in zes talen, alle controles. Exportformaat 6 met de afmetingen van
      schepen en de ligplaatsen; oudere exports blijven importeerbaar. Gedownloade kaarten en foto's gaan
      niet mee, dat staat ook bij de knop; bij een import blijven ze op de computer staan. Op 22 december
      2026 getest in een losse testversie van de Mac-app: exporteren, gegevens wissen, importeren, en
      alles was precies terug. Op Windows is 1.6 nog niet getest.
- [x] Uitgebracht als 1.6.1 op 22 december 2026 (1.6.0 is nooit verschenen: een routetest was op Windows te
      traag). Op Windows gebouwd, nog niet uitgeprobeerd.

## 2.0 — alles in Rust, en afronden
Besluit van de gebruiker (22 december 2026): voor 2.0 wordt de app herschreven in Rust, zodat de grote
release sneller en beter is en meer biedt dan alleen opgeloste fouten. Nog niet begonnen; pas starten
als de gebruiker erom vraagt.
- [ ] Vooraf meten waar de app nu traag is (starten, wereldbol, lange vaarroutes, geheugen), op Mac en
      Windows, zodat 2.0 aantoonbaar sneller is.
- [ ] Vooraf kiezen, met de gebruiker: ook de schermen in Rust (en met welke bibliotheek), of eerst al
      het rekenwerk. Proef met één scherm: ziet het er even goed uit, en werken zes talen,
      toetsenbord, schermlezer en Windows?
- [ ] Rekenwerk naar Rust, per onderdeel, met de bestaande tests als maatstaf: vaarroutes, reizen uit
      tekst, statistieken, PDF's, database.
- [ ] Besluit van de gebruiker (22 december 2026): alles wat getekend wordt, gaat via de grafische kaart,
      rechtstreeks aangestuurd vanuit Rust (`wgpu`: Metal op de Mac, DirectX 12 op Windows). Kustlijnen,
      kaarten, foto's en routes gaan één keer naar de grafische kaart; draaien, zoomen en de bolvorm
      rekent die zelf uit. De processor tekent niets en rekent niet per beeldje aan punten.
- [ ] Op verzoek: bij het starten kijkt de app eerst welke grafische kaart er is, ingebouwd of los, en
      verdeelt daarna het werk:
      - Werkt er een grafische kaart (een kleine proef slaagt, niet alleen "aanwezig")? Dan tekent die alles.
        Zijn er meer, dan de zuinige ingebouwde, tenzij die te traag blijkt.
      - Kan die weinig aan? Dan minder detail: kleinere kaartbeelden en minder kustpunten.
      - Geen bruikbare, of alleen een nagebootste? Dan tekent de processor, eenvoudiger en zonder
        animaties. De app opent altijd.
      - Valt de grafische kaart tijdens gebruik weg (slaapstand, nieuwe driver, dock eraf)? Opnieuw kijken.
- [ ] Op verzoek, bij Instellingen → Weergave (met erbij welke grafische kaart in gebruik is):
      - **Tekenen met:** Automatisch (standaard), Grafische kaart of Processor.
      - **Detail:** Automatisch (standaard), Hoog, Middel of Laag. Lager betekent een lagere resolutie van
        de bol en de kaarten, minder kustpunten, kleinere foto's en geen animaties. Tekst en knoppen
        blijven altijd scherp, en havens, routes en ligplaatsen blijven allemaal zichtbaar.
      - Een keuze werkt meteen, zonder herstarten, en geldt alleen voor deze computer (niet in de export).
      - Loopt het tekenen na een keuze vast, dan start de app de volgende keer weer op Automatisch en
        zegt dat erbij. Blijft het haperen, dan stelt de app zelf een lager detail voor.
- [ ] Alleen tekenen als er iets verandert, zodat de accu niet leegloopt.
- [ ] Bestaande gegevens en exports blijven werken; bijwerken gaat via "Zoek naar updates".
- [ ] Fouten en onderdelen die nog niet goed werken, verzameld uit 1.4 t/m 1.6.
