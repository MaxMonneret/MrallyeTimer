#!/bin/bash
# Lancé par GitHub sur un téléphone virtuel : l'appli s'ouvre-t-elle, et le mode course tourne-t-il ?
set -e
mkdir -p captures
P=com.monneret.mrallye
adb install MrallyeTimer.apk
adb logcat -c
adb shell monkey -p $P -c android.intent.category.LAUNCHER 1
sleep 25
adb exec-out screencap -p > captures/1-accueil.png
adb shell uiautomator dump /sdcard/ui.xml >/dev/null
XY=$(adb shell cat /sdcard/ui.xml | grep -oP 'text="Mode course"[^>]*bounds="\[\K[0-9]+,[0-9]+\]\[[0-9]+,[0-9]+' | head -1 | awk -F'[],[]+' '{print int(($1+$3)/2), int(($2+$4)/2)}')
echo "Bouton Mode course : $XY"
[ -n "$XY" ] && adb shell input tap $XY
sleep 20
adb exec-out screencap -p > captures/2-course.png
adb logcat -d > captures/journal.txt
if ! adb shell pidof $P; then echo "L'appli s'est fermée"; grep -A30 -E "FATAL|AndroidRuntime" captures/journal.txt | head -60; exit 1; fi
[ -n "$XY" ]
