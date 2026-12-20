# cardio-garmin

Lille funktion på Vercel, som cardio-appen (https://thomaswolfsberg.github.io/cardio/) bruger til at hente egne data fra Garmins personlige API. Garmins server kan ikke kaldes direkte fra en browser, så funktionen sender kaldet videre. Bygget efter samme princip som gym-garmin, men helt adskilt fra den.

- `api/garmin.js`: tager imod nøgle og en handling (POST), bytter nøglen til et adgangstoken hos Garmin og henter:
  - `liste`: aktivitetslisten for en periode på højst 14 dage,
  - `aktivitet`: Garmins opsummering af én aktivitet,
  - `fil`: originalfilen for én aktivitet (sendes videre byte for byte).
  Garmins svar sendes uændret tilbage. Intet gemmes eller logges af koden.
- Browsere kan kun kalde den fra https://thomaswolfsberg.github.io. Den henter kun fra en fast liste af Garmin-adresser.
- `vercel.json`: samme indstilling som gym-garmin.
- `test/garmin.test.js`: test med en falsk Garmin (`node test/garmin.test.js`).

Ingen nøgle eller data ligger i dette repo.
