import json,sys
old,new,reps,oses=sys.argv[1],sys.argv[2],int(sys.argv[3]),sys.argv[4].split(',')
inc=[{"os":o,"side":s,"tag":t,"n":n} for o in oses for n in range(1,reps+1) for s,t in(("old",old),("new",new))]
open('.github/workflows/runtime-mac.yml','w').write(f'''name: Throwaway Mac runtime check
on:
  push:
    branches: [clean-trial-runtime-mac]
permissions:
  contents: read
jobs:
  live:
    name: ${{{{ matrix.os }}}} ${{{{ matrix.side }}}} ${{{{ matrix.n }}}}
    strategy:
      fail-fast: false
      matrix:
        include: {json.dumps(inc)}
    runs-on: ${{{{ matrix.os }}}}
    timeout-minutes: 45
    steps:
      - uses: actions/checkout@v6
        with: {{ persist-credentials: false }}
      - uses: actions/setup-node@v6
        with: {{ node-version: 24 }}
      - name: Unpack the build
        run: |
          mkdir -p /private/tmp/trial/app
          curl -fsSL --retry 5 -o "$RUNNER_TEMP/o.dmg" "https://github.com/stablyai/orca-adhoc/releases/download/${{{{ matrix.tag }}}}/orca-macos-arm64.dmg"
          hdiutil attach -nobrowse -readonly -mountpoint "$RUNNER_TEMP/dmg" "$RUNNER_TEMP/o.dmg" >/dev/null
          ditto "$RUNNER_TEMP/dmg/Orca.app" /private/tmp/trial/app/Orca.app
          hdiutil detach "$RUNNER_TEMP/dmg" >/dev/null
          sw_vers; uname -m
          codesign --verify --deep --strict /private/tmp/trial/app/Orca.app && echo signature ok
      - name: Use it
        env: {{ TRIAL_ROOT: /private/tmp/trial/root, TRIAL_APP: /private/tmp/trial/app/Orca.app, TRIAL_OUT: out, TRIAL_SWEEP: '1' }}
        run: export TRIAL_OUT="$PWD/out"; mkdir -p "$TRIAL_ROOT"; node drive.mjs
      - if: always()
        uses: actions/upload-artifact@v4
        with: {{ name: "${{{{ matrix.os }}}}-${{{{ matrix.side }}}}-${{{{ matrix.n }}}}", path: out, retention-days: 3 }}
''')
