using Android.App;
using Android.Content;
using Android.Content.PM;
using Android.Locations;
using Android.Media;
using Android.OS;
using Android.Views;

namespace MrallyeTimer;

public class AndroidDevice(Activity activity) : Java.Lang.Object, IDevice, ILocationListener
{
    readonly LocationManager _location = (LocationManager)activity.GetSystemService(Context.LocationService)!;
    ToneGenerator? _tone;
    bool _race;

    public event Action<double, double, double, double?, double>? Fix;
    public event Action? Button;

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

    public void Beep(int ms)
    {
        if (ms < 50) return;
        _tone ??= new ToneGenerator(Android.Media.Stream.Music, 100);
        _tone.StartTone(ms > 300 ? Tone.CdmaHighL : Tone.PropBeep, ms);
    }
}
