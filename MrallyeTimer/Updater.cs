using System.Net;

namespace MrallyeTimer;

/// <summary>
/// Mises à jour depuis les versions publiées sur GitHub. La version « v2.N » a le numéro interne 100 + N.
/// Android vérifie que le nouvel APK porte la même signature et demande toujours la confirmation.
/// </summary>
public static class Updater
{
    const string Releases = "https://github.com/MaxMonneret/MrallyeTimer/releases/";

    /// <summary>Renvoie la version disponible (ex. « 2.5 »), ou null si l'appli est à jour.</summary>
    public static async Task<string?> CheckAsync()
    {
        using var http = new HttpClient(new HttpClientHandler { AllowAutoRedirect = false }) { Timeout = TimeSpan.FromSeconds(15) };
        using var r = await http.GetAsync(Releases + "latest"); // redirige vers …/tag/v2.N
        var tag = r.Headers.Location?.ToString().Split('/').Last() ?? "";
        return tag.StartsWith("v2.") && int.TryParse(tag[3..], out var n)
            && int.TryParse(AppInfo.BuildString, out var current) && 100 + n > current ? tag[1..] : null;
    }

    public static async Task InstallAsync(string version, Action<int> progress)
    {
        var file = Path.Combine(FileSystem.CacheDirectory, "MrallyeTimer.apk");
        using (var http = new HttpClient { Timeout = Timeout.InfiniteTimeSpan })
        using (var r = await http.GetAsync($"{Releases}download/v{version}/MrallyeTimer.apk", HttpCompletionOption.ResponseHeadersRead))
        {
            if (r.StatusCode != HttpStatusCode.OK) throw new InvalidOperationException($"Téléchargement impossible ({(int)r.StatusCode})");
            long total = r.Content.Headers.ContentLength ?? 0, done = 0;
            await using var input = await r.Content.ReadAsStreamAsync();
            await using var output = File.Create(file);
            var buffer = new byte[128 * 1024];
            int read, last = -1;
            while ((read = await input.ReadAsync(buffer)) > 0)
            {
                await output.WriteAsync(buffer.AsMemory(0, read));
                done += read;
                int percent = total > 0 ? (int)(done * 100 / total) : 0;
                if (percent != last) progress(last = percent);
            }
            if (total > 0 && done != total) throw new InvalidOperationException("Téléchargement interrompu");
        }
        await Launcher.OpenAsync(new OpenFileRequest("MrallyeTimer", new ReadOnlyFile(file, "application/vnd.android.package-archive")));
    }
}
