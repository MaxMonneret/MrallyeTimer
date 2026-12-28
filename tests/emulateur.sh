#!/bin/bash
# Lancé par GitHub sur un téléphone virtuel : l'appli s'ouvre-t-elle, le mode course tourne-t-il, se met-elle à jour ?
mkdir -p captures
P=com.monneret.mrallyetimer

photo() { adb exec-out screencap -p > "captures/$1.png"; }
version() { adb shell dumpsys package $P | grep -oP 'versionCode=\K[0-9]+' | head -1; }
ouvre() { adb shell monkey -p $P -c android.intent.category.LAUNCHER 1 >/dev/null; sleep 20; }

# Touche un élément d'après son texte (expression régulière). 6 essais.
touche() {
  local xy
  for n in 1 2 3 4 5 6; do
    adb shell uiautomator dump /sdcard/ui.xml >/dev/null 2>&1
    adb shell cat /sdcard/ui.xml > captures/ecran.xml
    xy=$(TEXTE="$1" python3 - <<'PY'
import os, re
for t in re.findall(r'<node [^>]*>', open('captures/ecran.xml', encoding='utf8').read()):
    if re.search(r'(text|content-desc)="(%s)"' % os.environ['TEXTE'], t, re.I):
        a, b, c, d = map(int, re.search(r'bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]', t).groups())
        print((a + c) // 2, (b + d) // 2); break
PY
)
    if [ -n "$xy" ]; then echo "Touche « $1 » : $xy"; adb shell input tap $xy; return 0; fi
    sleep 5
  done
  echo "Introuvable : « $1 »"; return 1
}
echec() { photo echec; adb logcat -d > captures/journal.txt; echo "ECHEC : $1"; grep -A30 -E "FATAL" captures/journal.txt | head -50; exit 1; }

adb install MrallyeTimer.apk || echec installation
ouvre; photo 1-accueil
adb shell input swipe 500 1700 500 500 300; sleep 2
touche "Mode course" || echec "mode course"
sleep 20; photo 2-course
adb shell pidof $P || echec "l'appli s'est fermée"

# Mise à jour depuis l'appli, avec la dernière version publiée
adb uninstall $P; adb install ancienne.apk || echec "ancienne version"
echo "Avant : $(version)"
ouvre; photo 3-maj
touche "Mettre à jour" || echec "proposition de mise à jour"
sleep 30; photo 4-android
if touche "Settings|Paramètres"; then
  sleep 4; touche "Allow from this source|Autoriser.*" || echec autorisation
  sleep 3; photo 5-autorisation; adb shell input keyevent BACK; sleep 5
fi
touche "Update|Install|Mettre à jour|Installer" || echec "écran d'installation"
sleep 25; photo 6-fini
echo "Après : $(version)"
adb logcat -d > captures/journal.txt
[ "$(version)" -gt 50 ] || echec "version inchangée"
