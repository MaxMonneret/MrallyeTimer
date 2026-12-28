using Android.App;
using Android.Content.PM;
using Android.OS;
using Android.Views;

namespace MrallyeTimer;

[Activity(Theme = "@style/Maui.SplashTheme", MainLauncher = true, LaunchMode = LaunchMode.SingleTop,
    ConfigurationChanges = ConfigChanges.ScreenSize | ConfigChanges.Orientation | ConfigChanges.UiMode |
        ConfigChanges.ScreenLayout | ConfigChanges.SmallestScreenSize | ConfigChanges.Density | ConfigChanges.Keyboard | ConfigChanges.KeyboardHidden)]
public class MainActivity : MauiAppCompatActivity
{
    AndroidDevice _device = null!;

    protected override void OnCreate(Bundle? savedInstanceState)
    {
        Device.Current = _device = new AndroidDevice(this);
        base.OnCreate(savedInstanceState);
    }

    // Les télécommandes photo Bluetooth se présentent comme un clavier qui appuie sur Volume + ou Entrée.
    public override bool DispatchKeyEvent(KeyEvent? e) =>
        e is not null && _device.OnKey(e) || base.DispatchKeyEvent(e);

    public override void OnWindowFocusChanged(bool hasFocus)
    {
        base.OnWindowFocusChanged(hasFocus);
        if (hasFocus) _device.ApplyBars();
    }

    protected override void OnDestroy()
    {
        _device.StopGps();
        base.OnDestroy();
    }
}
