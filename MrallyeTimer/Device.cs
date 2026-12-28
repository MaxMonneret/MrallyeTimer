namespace MrallyeTimer;

/// <summary>Ce que l'appli demande au téléphone. Implémenté dans Platforms/Android.</summary>
public interface IDevice
{
    /// <summary>heure GPS (ms), latitude, longitude, vitesse (m/s) ou null, précision (m).</summary>
    event Action<double, double, double, double?, double>? Fix;
    /// <summary>Touche volume ou bouton Bluetooth, uniquement en mode course.</summary>
    event Action? Button;
    void StartGps();
    void StopGps();
    bool GpsEnabled { get; }
    /// <summary>Ouvre l'écran Android où l'on active la localisation.</summary>
    void OpenLocationSettings();
    void SetRaceMode(bool on);
    /// <summary>Dictée : « start » quand on commence à parler, « text » pour le résultat, « error » sinon.</summary>
    event Action<string, string>? Speech;
    void Listen();
    void StopListening();
    /// <summary>Garde l'écran allumé (reconnaissance).</summary>
    void KeepAwake(bool on);
    void Beep(int ms);
}

public static class Device
{
    public static IDevice Current { get; set; } = null!;
}
