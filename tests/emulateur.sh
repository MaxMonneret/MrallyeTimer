#!/bin/bash
# Lancé par GitHub sur un téléphone virtuel : l'appli s'ouvre-t-elle, et le mode course tourne-t-il ?
set -e
mkdir -p captures
P=com.monneret.mrallyetimer
adb install MrallyeTimer.apk
adb logcat -c
adb shell monkey -p $P -c android.intent.category.LAUNCHER 1
sleep 25
adb exec-out screencap -p > captures/1-accueil.png
adb shell input swipe 500 1700 500 500 300
sleep 3
XY=""
for n in 1 2 3; do
  adb shell uiautomator dump /sdcard/ui.xml || true
  adb shell cat /sdcard/ui.xml > captures/ecran.xml
  XY=$(python3 - <<'PY'
import re
for t in re.findall(r'<node [^>]*>', open('captures/ecran.xml', encoding='utf8').read()):
    if re.search(r'(text|content-desc)="Mode course"', t):
        a, b, c, d = map(int, re.search(r'bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]', t).groups())
        print((a + c) // 2, (b + d) // 2); break
PY
)
  [ -n "$XY" ] && break
  sleep 5
done
echo "Bouton Mode course : $XY"
[ -n "$XY" ] && adb shell input tap $XY
sleep 20
adb exec-out screencap -p > captures/2-course.png
adb logcat -d > captures/journal.txt
if ! adb shell pidof $P; then echo "L'appli s'est fermée"; grep -A30 -E "FATAL|AndroidRuntime" captures/journal.txt | head -60; exit 1; fi
[ -n "$XY" ]
