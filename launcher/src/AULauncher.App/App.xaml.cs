using System.Windows;

namespace AULauncher.App;

[System.Diagnostics.CodeAnalysis.SuppressMessage("Design", "CA1001", Justification = "WPF Application IDisposable değildir; mutex OnExit'te bırakılır.")]
public partial class App : Application
{
    private Mutex? _single;

    protected override void OnStartup(StartupEventArgs e)
    {
        // Aynı anda tek launcher: iki örnek aynı oturum anahtarıyla çakışmasın.
        _single = new Mutex(initiallyOwned: true, @"Local\AU_launcher_single_instance", out var created);
        if (!created)
        {
            MessageBox.Show("AU_launcher zaten açık.", "AU_launcher", MessageBoxButton.OK, MessageBoxImage.Information);
            Shutdown();
            return;
        }
        base.OnStartup(e);
        new MainWindow().Show();
    }

    protected override void OnExit(ExitEventArgs e)
    {
        _single?.Dispose();
        base.OnExit(e);
    }
}

