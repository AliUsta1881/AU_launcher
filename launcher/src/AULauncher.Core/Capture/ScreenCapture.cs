using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;
using AULauncher.Core.Scanning;

namespace AULauncher.Core.Capture;

public interface IScreenCapture
{
    /// <summary>Tüm masaüstünün JPEG görüntüsü (≤ 3.5 MB) ya da alınamazsa null.</summary>
    byte[]? CaptureJpeg();
}

/// <summary>
/// GDI ile masaüstü görüntüsü. Yalnız tespit anında bir kez alınır.
/// DirectX özel tam ekran modunda oyun penceresi siyah görünebilir (bilinen sınır).
/// </summary>
public sealed class GdiScreenCapture : IScreenCapture
{
    public const int MaxBytes = 3_500_000;
    private const int MaxWidth = 1920;
    private const int SmXVirtualScreen = 76, SmYVirtualScreen = 77, SmCxVirtualScreen = 78, SmCyVirtualScreen = 79;

    public byte[]? CaptureJpeg()
    {
        try
        {
            var x = NativeMethods.GetSystemMetrics(SmXVirtualScreen);
            var y = NativeMethods.GetSystemMetrics(SmYVirtualScreen);
            var w = NativeMethods.GetSystemMetrics(SmCxVirtualScreen);
            var h = NativeMethods.GetSystemMetrics(SmCyVirtualScreen);
            if (w <= 0 || h <= 0) return null;

            using var full = new Bitmap(w, h, PixelFormat.Format24bppRgb);
            using (var g = Graphics.FromImage(full))
            {
                g.CopyFromScreen(x, y, 0, 0, new Size(w, h), CopyPixelOperation.SourceCopy);
            }

            var scale = Math.Min(1.0, MaxWidth / (double)w);
            using var scaled = new Bitmap(Math.Max(1, (int)(w * scale)), Math.Max(1, (int)(h * scale)), PixelFormat.Format24bppRgb);
            using (var g = Graphics.FromImage(scaled))
            {
                g.InterpolationMode = InterpolationMode.HighQualityBilinear;
                g.DrawImage(full, 0, 0, scaled.Width, scaled.Height);
            }

            foreach (var quality in new long[] { 70, 50, 35 })
            {
                var bytes = Encode(scaled, quality);
                if (bytes.Length <= MaxBytes) return bytes;
            }
            return null;
        }
        catch (Exception ex) when (ex is ExternalException or ArgumentException or InvalidOperationException or OutOfMemoryException)
        {
            return null;
        }
    }

    private static byte[] Encode(Bitmap bitmap, long quality)
    {
        var codec = ImageCodecInfo.GetImageEncoders().First(c => c.FormatID == ImageFormat.Jpeg.Guid);
        using var parameters = new EncoderParameters(1);
        parameters.Param[0] = new EncoderParameter(Encoder.Quality, quality);
        using var ms = new MemoryStream();
        bitmap.Save(ms, codec, parameters);
        return ms.ToArray();
    }
}
