using Android.App;
using Android.Content;
using Android.Content.PM;
using Android.Locations;
using Android.Media;
using Android.OS;
using Android.Runtime;
using Android.Speech;
using Android.Views;

namespace MrallyeTimer;

public class AndroidDevice(Activity activity) : Java.Lang.Object, IDevice, ILocationListener, IRecognitionListener
{
    readonly LocationManager _location = (LocationManager)activity.GetSystemService(Context.LocationService)!;
    ToneGenerator? _tone;
    SpeechRecognizer? _speech;
    bool _race;

    public event Action<double, double, double, double?, double>? Fix;
    public event Action? Button;
    public event Action<string, string>? Speech;

    public void StartGps()
    {
        StopGps();
        // Puce GPS directement, à la cadence maximale : plus précis pour un chrono que la position « fusionnée ».
        _location.RequestLocationUpdates(LocationManager.GpsProvider, 0L, 0f, this, Looper.MainLooper);
    }

    public bool GpsEnabled => _location.IsProviderEnabled(LocationManager.GpsProvider);

    public void OpenLocationSettings() => activity.StartActivity(new Intent(Android.Provider.Settings.ActionLocationSourceSettings));

    public void StopGps() => _location.RemoveUpdates(this);

    public void OnLocationChanged(Android.Locations.Location l) =>
        Fix?.Invoke(l.Time, l.Latitude, l.Longitude, l.HasSpeed ? l.Speed : null, l.HasAccuracy ? l.Accuracy : 10);
    public void OnProviderDisabled(string provider) { }
    public void OnProviderEnabled(string provider) { }
    public void OnStatusChanged(string? provider, Availability status, Bundle? extras) { }

    public bool OnKey(KeyEvent e)
    {
        if (!_race || e.KeyCode is not (Keycode.VolumeUp or Keycode.VolumeDown or Keycode.Enter or Keycode.NumpadEnter
            or Keycode.Space or Keycode.Camera or Keycode.Headsethook or Keycode.MediaPlayPause)) return false;
        if (e.Action == KeyEventActions.Down && e.RepeatCount == 0) Button?.Invoke();
        return true;
    }

    public void SetRaceMode(bool on)
    {
        _race = on;
        activity.RequestedOrientation = on ? ScreenOrientation.SensorLandscape : ScreenOrientation.Unspecified;
        KeepAwake(on);
        ApplyBars();
        // La rotation peut faire réapparaître les barres : on les masque de nouveau une fois l'écran tourné.
        activity.Window?.DecorView.PostDelayed(ApplyBars, 700);
    }

    public void ApplyBars()
    {
        bool on = _race;
        if (on) activity.Window?.AddFlags(WindowManagerFlags.Fullscreen);
        else activity.Window?.ClearFlags(WindowManagerFlags.Fullscreen);
        if (OperatingSystem.IsAndroidVersionAtLeast(30) && activity.Window?.InsetsController is { } bars)
        {
            bars.SystemBarsBehavior = (int)WindowInsetsControllerBehavior.ShowTransientBarsBySwipe;
            if (on) bars.Hide(WindowInsets.Type.SystemBars());
            else bars.Show(WindowInsets.Type.SystemBars());
        }
    }

    public void KeepAwake(bool on)
    {
        if (on) activity.Window?.AddFlags(WindowManagerFlags.KeepScreenOn);
        else activity.Window?.ClearFlags(WindowManagerFlags.KeepScreenOn);
    }

    public void Listen()
    {
        if (!SpeechRecognizer.IsRecognitionAvailable(activity))
            throw new InvalidOperationException("Dictée absente de ce téléphone : installe ou active l'application Google");
        if (_speech is null)
        {
            _speech = SpeechRecognizer.CreateSpeechRecognizer(activity)!;
            _speech.SetRecognitionListener(this);
        }
        _speech.Cancel();
        var i = new Intent(RecognizerIntent.ActionRecognizeSpeech);
        i.PutExtra(RecognizerIntent.ExtraLanguageModel, RecognizerIntent.LanguageModelFreeForm);
        i.PutExtra(RecognizerIntent.ExtraLanguage, "fr-FR");
        i.PutExtra(RecognizerIntent.ExtraPreferOffline, true); // pas de réseau en spéciale
        i.PutExtra(RecognizerIntent.ExtraPartialResults, true);
        _speech.StartListening(i);
    }

    public void StopListening() => _speech?.StopListening();

    static string? First(Bundle? b) => b?.GetStringArrayList(SpeechRecognizer.ResultsRecognition)?.FirstOrDefault();
    public void OnBeginningOfSpeech() => Speech?.Invoke("start", "");
    public void OnPartialResults(Bundle? b) { if (First(b) is { Length: > 0 } t) Speech?.Invoke("partial", t); }
    public void OnResults(Bundle? b) => Speech?.Invoke("text", First(b) ?? "");
    public void OnError([GeneratedEnum] SpeechRecognizerError error) => Speech?.Invoke("error", (int)error switch
    {
        6 or 7 => "Rien entendu, recommence",
        1 or 2 or 4 or 12 or 13 => "Dictée hors ligne indisponible : télécharge le français dans les réglages vocaux de Google",
        9 => "Micro non autorisé",
        _ => $"Dictée interrompue ({(int)error})"
    });
    public void OnBufferReceived(byte[]? buffer) { }
    public void OnEndOfSpeech() { }
    public void OnEvent(int eventType, Bundle? b) { }
    public void OnReadyForSpeech(Bundle? b) => Speech?.Invoke("ready", "");
    public void OnRmsChanged(float rms) { }

    public void Beep(int ms)
    {
        if (ms < 50) return;
        _tone ??= new ToneGenerator(Android.Media.Stream.Music, 100);
        _tone.StartTone(ms > 300 ? Tone.CdmaHighL : Tone.PropBeep, ms);
    }
}
