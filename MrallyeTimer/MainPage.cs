using System.Text.Json;
using System.Text.Json.Nodes;

namespace MrallyeTimer;

/// <summary>
/// Affiche l'interface (Resources/Raw/wwwroot) et répond à ses demandes.
/// Côté JavaScript, ces demandes sont dans host.js.
/// </summary>
public class MainPage : ContentPage
{
    readonly HybridWebView _web = new() { HybridRoot = "wwwroot", DefaultFile = "index.html" };
    readonly string _dir = Path.Combine(FileSystem.AppDataDirectory, "mrt");
    SharePointUploader? _sharePoint;
    string _sharePointKey = "";
    CancellationTokenSource? _voice;
    Locale? _french;

    public MainPage()
    {
        Directory.CreateDirectory(_dir);
        BackgroundColor = Color.FromArgb("#0D0D0E");
        SafeAreaEdges = SafeAreaEdges.All;
        Content = _web;
        // Les messages du WebView arrivent sur un fil secondaire. Autorisations, écran et installation exigent le fil principal.
        _web.RawMessageReceived += (_, e) => MainThread.BeginInvokeOnMainThread(async () => await OnMessage(e.Message));
        Device.Current.Fix += (t, lat, lon, v, acc) =>
            Send(new JsonObject { ["ev"] = "fix", ["t"] = t, ["lat"] = lat, ["lon"] = lon, ["v"] = v, ["acc"] = acc });
        Device.Current.Speech += (kind, text) => Send(new JsonObject { ["ev"] = "speech", ["kind"] = kind, ["text"] = text });
        Device.Current.Button += () => Send(new JsonObject { ["ev"] = "button" });
    }

    void Send(JsonObject m)
    {
        var text = m.ToJsonString();
        Dispatcher.Dispatch(() => _web.SendRawMessage(text));
    }

    /// <summary>L'appli revient de l'arrière-plan : l'interface en profite pour chercher une mise à jour.</summary>
    public void OnResumed() => Send(new JsonObject { ["ev"] = "resume" });

    protected override bool OnBackButtonPressed()
    {
        Send(new JsonObject { ["ev"] = "back" });
        return true;
    }

    async Task OnMessage(string? message)
    {
        if (message is null) return;
        using var doc = JsonDocument.Parse(message);
        var m = doc.RootElement;
        var reply = new JsonObject { ["id"] = m.GetProperty("id").GetInt32() };
        try { reply["result"] = await Handle(m.GetProperty("op").GetString()!, m); }
        catch (Exception ex) { reply["error"] = ex.InnerException?.Message ?? ex.Message; }
        Send(reply);
    }

    string FileFor(JsonElement m) => Path.Combine(_dir, Path.GetFileName(m.GetProperty("key").GetString()!) + ".json");

    async Task<string?> Handle(string op, JsonElement m)
    {
        switch (op)
        {
            case "get":
                var file = FileFor(m);
                return File.Exists(file) ? File.ReadAllText(file) : null;
            case "set":
                // Écrit à côté puis remplace : une coupure en pleine écriture n'abîme pas les données.
                var target = FileFor(m);
                File.WriteAllText(target + ".tmp", m.GetProperty("value").GetString());
                File.Move(target + ".tmp", target, true);
                return null;
            case "del":
                File.Delete(FileFor(m));
                return null;
            case "gps":
                if (!m.GetProperty("on").GetBoolean()) { Device.Current.StopGps(); return null; }
                if (await Permissions.RequestAsync<Permissions.LocationWhenInUse>() != PermissionStatus.Granted)
                    throw new InvalidOperationException("gps-refuse");
                if (!Device.Current.GpsEnabled) throw new InvalidOperationException("gps-eteint");
                Device.Current.StartGps();
                return null;
            case "listen":
                if (!m.GetProperty("on").GetBoolean()) { Device.Current.StopListening(); return null; }
                if (await Permissions.RequestAsync<Permissions.Microphone>() != PermissionStatus.Granted)
                    throw new InvalidOperationException("Micro non autorisé : Paramètres > Applications > MrallyeTimer > Autorisations");
                Device.Current.Listen();
                return null;
            case "say":
                _voice?.Cancel(); // la note suivante remplace celle en cours
                _voice = new CancellationTokenSource();
                _french ??= (await TextToSpeech.GetLocalesAsync()).FirstOrDefault(l => l.Language.StartsWith("fr", StringComparison.OrdinalIgnoreCase));
                await TextToSpeech.SpeakAsync(m.GetProperty("text").GetString()!, new SpeechOptions { Locale = _french, Volume = 1f }, _voice.Token);
                return null;
            case "gpssettings":
                if (Device.Current.GpsEnabled) AppInfo.ShowSettingsUI(); // le GPS est allumé : c'est l'autorisation qui manque
                else Device.Current.OpenLocationSettings();
                return null;
            case "race":
                Device.Current.SetRaceMode(m.GetProperty("on").GetBoolean());
                return null;
            case "awake":
                Device.Current.KeepAwake(m.GetProperty("on").GetBoolean());
                return null;
            case "beep":
                Device.Current.Beep(m.GetProperty("ms").GetInt32());
                return null;
            case "secret":
                await SecureStorage.SetAsync(m.GetProperty("key").GetString()!, m.GetProperty("value").GetString()!);
                return null;
            case "version":
                return AppInfo.BuildString;
            case "checkupdate":
                return await Updater.CheckAsync();
            case "update":
                await Updater.InstallAsync(m.GetProperty("version").GetString()!, p => Send(new JsonObject { ["ev"] = "progress", ["percent"] = p }));
                return null;
            case "share":
                var path = Path.Combine(FileSystem.CacheDirectory, Path.GetFileName(m.GetProperty("name").GetString()!));
                await File.WriteAllTextAsync(path, m.GetProperty("text").GetString());
                await Share.RequestAsync(new ShareFileRequest("Temps du rallye", new ShareFile(path, "text/csv")));
                return null;
            case "signin":
                _sharePoint = null;
                var sp = await SharePoint(m.GetProperty("config"));
                await sp.SignInAsync((code, url) => Send(new JsonObject { ["ev"] = "code", ["code"] = code, ["url"] = url }), CancellationToken.None);
                await SecureStorage.SetAsync("sharepoint", sp.RefreshToken ?? "");
                return null;
            case "upload":
                await Upload(m);
                return null;
            default:
                throw new NotSupportedException(op);
        }
    }

    static string Text(JsonElement c, string name) => c.GetProperty(name).GetString() ?? "";

    async Task<SharePointUploader> SharePoint(JsonElement c)
    {
        var key = c.GetRawText();
        if (_sharePoint is null || _sharePointKey != key)
        {
            _sharePoint = new SharePointUploader(Text(c, "tenant"), Text(c, "client"), Text(c, "site"), Text(c, "folder"),
                await SecureStorage.GetAsync("sharepoint") is { Length: > 0 } t ? t : null);
            _sharePointKey = key;
        }
        return _sharePoint;
    }

    async Task Upload(JsonElement m)
    {
        var c = m.GetProperty("config");
        IUploader up = Text(m, "target") == "ftp"
            ? new FtpUploader(Text(c, "host"), c.GetProperty("port").GetInt32(), Text(c, "user"),
                await SecureStorage.GetAsync("ftp") ?? "", Text(c, "folder"), c.GetProperty("tls").GetBoolean())
            : await SharePoint(c);
        foreach (var f in m.GetProperty("files").EnumerateArray())
            await up.UploadAsync(Text(f, "folder"), Text(f, "name"), System.Text.Encoding.UTF8.GetBytes(Text(f, "text")));
        if (up is SharePointUploader { RefreshToken: { } token }) await SecureStorage.SetAsync("sharepoint", token);
    }
}
