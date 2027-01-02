# NYC Subway Challenge

A Subway Challenge game played on a sped-up replay of one real day of trains, in New York and Boston. Chicago is built but not published yet: we're waiting on permission to use its data. Washington, DC is built too, but runs to the timetable until we record real trains.

    npm install
    npm run data                 # download and shrink the last 7 days (needs curl, tar and unzip)
    npm run data:boston          # the same for Boston, and data:chicago or data:dc for the others
    npm run land                 # rebuild the shorelines (rarely needed, downloads about 90 MB)
    python3 tools/prepare-walks.py   # rebuild the walking routes (rarely needed, needs: pip install pyarrow)
    python3 tools/prepare-walks.py boston   # the same for another city, after its npm run data:...
    python3 tools/prepare-water.py boston   # rebuild its water (needs: pip install pyarrow shapely)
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
- `tools/prepare-city.ts` does the same for every other city, `tools/cities.json` describes them, and `tools/shared.ts` holds what every city uses
- `src/timetable.ts` fills holes in a recording from the timetable
- `src/cities.ts` holds each city's records, challenges and credits
- `.github/workflows/daily.yml` refreshes the trains every morning
- `.github/workflows/record-london.yml` is a trial that records London's Tube all day, with `tools/record_london.py`, and rebuilds the trains that ran, with `tools/rebuild_london.py`. Check them with `python3 -m unittest discover -s test`
- `.github/workflows/record-dc.yml` does the same for Washington, with `tools/record_dc.py` and `tools/rebuild_dc.py`. It needs a free WMATA key saved as a GitHub secret called `WMATA_KEY`
- `tools/prepare-land.ts` builds the land shapes
- `tools/prepare-walks.py` finds the shortest walks along real streets
- `src/clean.ts` repairs mistakes in the recordings
- `src/replay.ts` works out where each train is
- `src/run.ts` holds the rules of a run: boarding, changing trains, counting stations
- `src/challenges.ts` lists the challenges, and `src/records.ts` the past records
- `src/recap.ts` works out where the time went in a run, and `src/picture.ts` draws the picture to share
- `src/steer.ts` bends the map's lines around stations they skip, and sets lines that share a track side by side
- `src/main.ts` draws the map and handles taps

New York train times: subwaydata.nyc. Station positions, tracks and change times: MTA static timetable. Official station numbers: data.ny.gov. City shorelines: NYC City Planning, from github.com/dwillis/nyc-maps. Land outside the city: GSHHG and US Census county shapes. Streets: OpenStreetMap contributors (ODbL), via Overture Maps.

Boston train times, map and change times: data provided by MassDOT and the MBTA. Chicago: data provided by Chicago Transit Authority, with train arrivals recorded by [Chicago LAMP](https://chicago-lamp.com) and the Yellow Line taken from the timetable. Washington: train data from [WMATA](https://developer.wmata.com). Water outside New York: OpenStreetMap contributors (ODbL), via Overture Maps. Records outside New York: [TransitRuns](https://www.transitruns.org). Not affiliated with any of the transit agencies.
