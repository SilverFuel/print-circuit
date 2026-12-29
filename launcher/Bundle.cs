using System;
using System.IO;
using System.IO.Compression;
using System.Reflection;
using System.Security.Cryptography;

// Only the downloadable Windows build embeds the runtime and dashboard.
internal static class Bundle
{
    private static string Hash(Stream data)
    {
        using (var sha = SHA256.Create())
            return BitConverter.ToString(sha.ComputeHash(data)).Replace("-", "");
    }

    private static bool Matches(string path, string expected)
    {
        if (!File.Exists(path)) return false;
        using (var file = File.OpenRead(path)) return Hash(file) == expected;
    }

    // Each build owns a separate folder. Never run a neighboring executable
    // from Downloads or an unverified cached copy of a bundled file.
    public static string Prepare(bool check)
    {
        var assembly = Assembly.GetExecutingAssembly();
        string root = check ? Path.GetTempPath() :
            Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
        using (var manifest = assembly.GetManifestResourceStream("files"))
        using (var zip = new ZipArchive(assembly.GetManifestResourceStream("payload"))) {
            // Leave room for installations under long Windows profile paths.
            string folder = Path.Combine(root, "Print Circuit", Hash(manifest).Substring(0, 24));
            manifest.Position = 0;
            using (var reader = new StreamReader(manifest)) {
                string line;
                while ((line = reader.ReadLine()) != null) {
                    string expected = line.Substring(0, 64), name = line.Substring(65);
                    string path = Path.GetFullPath(Path.Combine(folder, name));
                    if (!path.StartsWith(folder + Path.DirectorySeparatorChar, StringComparison.OrdinalIgnoreCase))
                        throw new InvalidDataException("Invalid file in Print Circuit.");
                    if (Matches(path, expected)) continue;
                    Directory.CreateDirectory(Path.GetDirectoryName(path));
                    string temp = Path.Combine(folder, Path.GetRandomFileName());
                    try {
                        zip.GetEntry(name).ExtractToFile(temp);
                        if (!Matches(temp, expected))
                            throw new InvalidDataException("The download is damaged. Download Print Circuit again.");
                        if (File.Exists(path)) File.Replace(temp, path, null);
                        else File.Move(temp, path);
                    } finally { if (File.Exists(temp)) File.Delete(temp); }
                }
            }
            return folder;
        }
    }
}
