# MrallyeTimer

Chrono de rallye pour Android : départ et arrivée au GPS, au bouton ou au timer, écart en direct avec ton meilleur passage, saisons, rallyes et spéciales, envoi FTP ou SharePoint.

## Installer sur le téléphone

**Sans câble** : ouvre https://maxmonneret.github.io/MrallyeTimer/ sur le téléphone et suis les étapes.

**Avec Visual Studio 2026** : ouvre `MrallyeTimer.sln`, branche le téléphone (débogage USB activé), choisis-le à côté du bouton vert, puis F5. Il faut la charge de travail *Développement .NET Multi-platform App UI*. Si le SDK Android manque : *Outils > Android > Gestionnaire du SDK Android*.

## Modifier l'interface

Tout est dans `MrallyeTimer/Resources/Raw/wwwroot`. Ouvre `index.html` dans Chrome pour voir le résultat sans compiler (F12 pour modifier en direct).

| Fichier | Rôle |
|---|---|
| `app.css` | couleurs, tailles, disposition |
| `app.js` | pages et mode course |
| `engine.js` | chrono, détection GPS, comparaison (testé par `node tests/engine.test.js`) |
| `host.js` | liaison avec le téléphone |

Côté C# : `MainPage.cs` répond à l'interface, `Uploads.cs` envoie les fichiers, `Platforms/Android` gère GPS, touches et bips.

## Sur une spéciale

1. *Rallyes* > **Reco d'une spéciale**. Arrêté sur la ligne, touche **Le départ est ici**, roule en composant les notes, puis touche **L'arrivée est ici**. La route, la longueur et les notes sont enregistrées.
   Deuxième passage de reco : ouvre la spéciale > **Revoir en roulant** pour corriger les notes.
2. *Course* > **GPS** > **Mode course**. Arrêté dans la zone de départ, le chrono part quand la voiture démarre. Lancé, il part au passage de la ligne.
3. Bouton **Notes** en mode course : vue copilote, la prochaine note en grand avec sa distance.
4. À partir du deuxième passage, l'écart s'affiche en vert ou en rouge, comparé au même endroit de la route.

Le GPS d'un téléphone donne une position par seconde. L'instant de passage est interpolé : compte environ 0,2 à 0,3 s de marge. Ce chrono ne remplace pas le chronométrage officiel. Vérifie que le règlement de l'épreuve autorise un appareil de ce type à bord.

## Notes et progression

- Onglet *Notes* : liste, écoute, ajout, reco et suivi en roulant. En reco, **Dicter** transforme « gauche quatre long » en `G4 long`, **Checkpoint** pose un point intermédiaire.
- Mode course : bouton **Voix** pour lire les notes en avance, écart annoncé à chaque checkpoint.
- *Temps* > **Analyser et progresser** : virages où le temps se perd, courbes d'écart et de vitesse, secteurs, temps idéal.

## SharePoint

Il faut une inscription d'application dans Microsoft Entra : *flux clients publics* autorisés, permission déléguée Microsoft Graph `Sites.ReadWrite.All`.

## Signature

`test.keystore` est une clé de test, publique par nature. Pour le Play Store, crée ta propre clé et ne la mets pas dans le dépôt.
