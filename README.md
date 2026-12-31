# NYC Subway Challenge

A sped-up replay of one real day on the NYC subway, growing into a Subway Challenge game.

    npm install
    npm run data                 # download and shrink the last 7 days (needs curl, tar and unzip)
    npm run land                 # rebuild the shorelines (rarely needed, downloads about 90 MB)
    python3 tools/prepare-walks.py   # rebuild the walking routes (rarely needed, needs: pip install pyarrow)
    npm run dev                  # play it in your browser while you edit
    npm test                     # check the rules
    npm run build                # make the finished web version in dist/


## Phone apps

The phone apps are the same web build inside a thin native shell, made by Capacitor. Needs Node 24.

    npm run build && npx cap sync        # copy the finished game into both apps
    cd android && ./gradlew assembleDebug   # Android test app (needs the Android SDK)
    npx cap open ios                     # iPhone app (needs a Mac with Xcode)

## What's where

- `android/` and `ios/` are the phone apps
- `tools/make-icons.mjs` draws the app icon and splash screen
- `tools/prepare-days.ts` turns raw recordings into small files
- `.github/workflows/daily.yml` refreshes the trains every morning
- `.github/workflows/record-london.yml` is a trial that records London's Tube all day, with `tools/record_london.py`, and rebuilds the trains that ran, with `tools/rebuild_london.py`. Check them with `python3 -m unittest discover -s test`
- `tools/prepare-land.ts` builds the land shapes
- `tools/prepare-walks.py` finds the shortest walks along real streets
- `src/clean.ts` repairs mistakes in the recordings
- `src/replay.ts` works out where each train is
- `src/run.ts` holds the rules of a run: boarding, changing trains, counting stations
- `src/challenges.ts` lists the challenges, and `src/records.ts` the past records
- `src/recap.ts` works out where the time went in a run, and `src/picture.ts` draws the picture to share
- `src/main.ts` draws the map and handles taps

Train times: subwaydata.nyc. Station positions, tracks and change times: MTA static timetable. Official station numbers: data.ny.gov. City shorelines: NYC City Planning, from github.com/dwillis/nyc-maps. Land outside the city: GSHHG and US Census county shapes. Streets: OpenStreetMap contributors (ODbL), via Overture Maps.
