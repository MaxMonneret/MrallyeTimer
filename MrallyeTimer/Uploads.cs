using System.Net;
using System.Net.Http.Headers;
using System.Text.Json;

namespace MrallyeTimer;

public interface IUploader
{
    Task UploadAsync(string folder, string fileName, byte[] content);
}

#pragma warning disable SYSLIB0014 // FtpWebRequest : ancien, mais intégré à .NET et sans dépendance
public class FtpUploader(string host, int port, string user, string password, string root, bool tls) : IUploader
{
    readonly HashSet<string> _known = new();

    FtpWebRequest Request(string path, string method)
    {
        var url = $"ftp://{host}:{port}/" + string.Join('/', path.Split('/', StringSplitOptions.RemoveEmptyEntries).Select(Uri.EscapeDataString));
        var r = (FtpWebRequest)WebRequest.Create(url);
        r.Method = method;
        r.Credentials = new NetworkCredential(user, password);
        r.EnableSsl = tls;
        r.UsePassive = true;
        r.UseBinary = true;
        r.KeepAlive = false;
        r.Timeout = r.ReadWriteTimeout = 20000;
        return r;
    }

    public Task UploadAsync(string folder, string fileName, byte[] content) => Task.Run(() =>
    {
        string path = "";
        foreach (var part in $"{root}/{folder}".Split('/', StringSplitOptions.RemoveEmptyEntries))
        {
            path += "/" + part;
            if (!_known.Add(path)) continue;
            try { using var _ = Request(path, WebRequestMethods.Ftp.MakeDirectory).GetResponse(); }
            catch (WebException e) when (e.Response is FtpWebResponse { StatusCode: FtpStatusCode.ActionNotTakenFileUnavailable or FtpStatusCode.ActionNotTakenFilenameNotAllowed }) { } // existe déjà
        }
        var req = Request($"{path}/{fileName}", WebRequestMethods.Ftp.UploadFile);
        using (var s = req.GetRequestStream()) s.Write(content);
        using var resp = req.GetResponse();
    });
}
#pragma warning restore SYSLIB0014

/// <summary>SharePoint via Microsoft Graph. Connexion par code à saisir sur microsoft.com/devicelogin.</summary>
public class SharePointUploader(string tenant, string clientId, string siteUrl, string root, string? refreshToken,
    HttpClient? http = null) : IUploader
{
    const string Scope = "offline_access Sites.ReadWrite.All";
    readonly HttpClient _http = http ?? new HttpClient { Timeout = TimeSpan.FromSeconds(30) };
    string? _access, _siteId;
    DateTime _expires;

    /// <summary>À conserver dans le stockage sécurisé : Microsoft le renouvelle à chaque connexion.</summary>
    public string? RefreshToken { get; private set; } = refreshToken;

    string Auth(string p) => $"https://login.microsoftonline.com/{Uri.EscapeDataString(tenant)}/oauth2/v2.0/{p}";

    async Task<JsonElement> PostAsync(string url, Dictionary<string, string> form)
    {
        using var r = await _http.PostAsync(url, new FormUrlEncodedContent(form));
        return JsonDocument.Parse(await r.Content.ReadAsStringAsync()).RootElement;
    }

    static string? Str(JsonElement e, string n) => e.TryGetProperty(n, out var v) ? v.GetString() : null;

    public async Task SignInAsync(Action<string, string> showCode, CancellationToken ct)
    {
        var d = await PostAsync(Auth("devicecode"), new() { ["client_id"] = clientId, ["scope"] = Scope });
        var code = Str(d, "device_code") ?? throw new InvalidOperationException(Str(d, "error_description") ?? "Connexion refusée");
        showCode(Str(d, "user_code")!, Str(d, "verification_uri")!);
        int wait = d.TryGetProperty("interval", out var i) ? i.GetInt32() : 5;
        while (true)
        {
            await Task.Delay(TimeSpan.FromSeconds(wait), ct);
            var t = await PostAsync(Auth("token"), new()
            {
                ["grant_type"] = "urn:ietf:params:oauth:grant-type:device_code", ["client_id"] = clientId, ["device_code"] = code
            });
            var err = Str(t, "error");
            if (err is null) { Accept(t); return; }
            if (err == "slow_down") wait += 5;
            else if (err != "authorization_pending") throw new InvalidOperationException(Str(t, "error_description") ?? err);
        }
    }

    void Accept(JsonElement t)
    {
        _access = Str(t, "access_token");
        RefreshToken = Str(t, "refresh_token") ?? RefreshToken;
        _expires = DateTime.UtcNow.AddSeconds(t.GetProperty("expires_in").GetInt32() - 120);
    }

    async Task<JsonElement> GraphAsync(HttpMethod method, string path, byte[]? body = null)
    {
        if (_access is null || DateTime.UtcNow >= _expires)
        {
            if (RefreshToken is null) throw new InvalidOperationException("SharePoint : connexion requise (Réglages)");
            var t = await PostAsync(Auth("token"), new()
            { ["grant_type"] = "refresh_token", ["client_id"] = clientId, ["refresh_token"] = RefreshToken, ["scope"] = Scope });
            if (Str(t, "error") is { } e) throw new InvalidOperationException(Str(t, "error_description") ?? e);
            Accept(t);
        }
        using var req = new HttpRequestMessage(method, "https://graph.microsoft.com/v1.0/" + path);
        req.Headers.Authorization = new AuthenticationHeaderValue("Bearer", _access);
        if (body is not null)
        {
            req.Content = new ByteArrayContent(body);
            req.Content.Headers.ContentType = new MediaTypeHeaderValue("application/octet-stream");
        }
        using var r = await _http.SendAsync(req);
        var text = await r.Content.ReadAsStringAsync();
        if (!r.IsSuccessStatusCode) throw new InvalidOperationException($"SharePoint : erreur {(int)r.StatusCode}");
        return JsonDocument.Parse(text).RootElement;
    }

    public async Task UploadAsync(string folder, string fileName, byte[] content)
    {
        if (_siteId is null)
        {
            var u = new Uri(siteUrl);
            var site = u.AbsolutePath.Trim('/');
            _siteId = Str(await GraphAsync(HttpMethod.Get, site.Length == 0 ? $"sites/{u.Host}" : $"sites/{u.Host}:/{site}"), "id");
        }
        var path = string.Join('/', $"{root}/{folder}/{fileName}".Split('/', StringSplitOptions.RemoveEmptyEntries).Select(Uri.EscapeDataString));
        await GraphAsync(HttpMethod.Put, $"sites/{_siteId}/drive/root:/{path}:/content", content);
    }
}
