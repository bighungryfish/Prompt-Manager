using System;
using System.Collections.Generic;
using System.IO;
using System.Net;
using System.Security.Cryptography;
using System.Security.Principal;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Web.Script.Serialization;

internal static class OfficialRelease
{
    internal const string Asset = "Prompt-Manager-Windows-x64.zip";
    private const string Repo = "bighungryfish/Prompt-Manager";
    private const string Fallback = "https://raw.githubusercontent.com/" + Repo + "/HEAD/updates/stable.json";
    internal const int PackageLimit = 128 * 1024 * 1024;

    internal static bool Elevated()
    {
        using (var identity = WindowsIdentity.GetCurrent())
            return new WindowsPrincipal(identity).IsInRole(WindowsBuiltInRole.Administrator);
    }

    internal static Version Newer(string tag, Version current)
    {
        Version version;
        if (tag == null || tag.Length > 24 ||
            !Regex.IsMatch(tag, @"\Av(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\z") ||
            !Version.TryParse(tag.Substring(1), out version) ||
            version <= new Version(current.Major, current.Minor, current.Build))
            throw new InvalidDataException("请选择高于当前版本的正式版。");
        return version;
    }

    internal static string Digest(string json, string tag, bool manifest = false)
    {
        var release = new JavaScriptSerializer().Deserialize<Dictionary<string, object>>(json);
        object tagValue, items;
        if (release == null || !release.TryGetValue("tag_name", out tagValue) || !Object.Equals(tagValue, tag) ||
            (release.ContainsKey("draft") && !Object.Equals(release["draft"], false)) ||
            (release.ContainsKey("prerelease") && !Object.Equals(release["prerelease"], false)))
            throw new InvalidDataException("官方发布标签或状态不符。");
        IDictionary<string, object> match = null;
        if (!release.TryGetValue("assets", out items) || !(items is System.Collections.IList))
            throw new InvalidDataException("官方更新包列表格式无效。");
        foreach (object item in (System.Collections.IEnumerable)items) {
            var asset = item as IDictionary<string, object>;
            object name, state;
            if (asset == null || !asset.TryGetValue("name", out name) || !(name is string))
                throw new InvalidDataException("官方更新包条目格式无效。");
            if (!Object.Equals(name, Asset)) continue;
            bool uploaded = asset.TryGetValue("state", out state) ? Object.Equals(state, "uploaded") : manifest;
            if (match != null || !uploaded)
                throw new InvalidDataException("官方更新包状态异常。");
            match = asset;
        }
        if (match == null) throw new InvalidDataException("未找到官方 Windows 更新包。");
        object value;
        if (!match.TryGetValue("digest", out value) || value == null) return null;
        string digest = value as string;
        if (digest == null || !Regex.IsMatch(digest, @"\Asha256:[0-9a-fA-F]{64}\z"))
            throw new InvalidDataException("官方 SHA256 格式无效。");
        return digest.Substring(7);
    }

    internal static string Sha256(Stream stream)
    {
        using (var sha = SHA256.Create())
            return BitConverter.ToString(sha.ComputeHash(stream)).Replace("-", "");
    }

    internal static void EnableSecureTls()
    {
        // Zero delegates negotiation to Windows. Legacy framework targets can
        // instead initialize this process-wide setting to SSL3 and TLS 1.0.
        var protocols = ServicePointManager.SecurityProtocol;
        if ((int)protocols != 0)
            ServicePointManager.SecurityProtocol = (protocols & ~(SecurityProtocolType.Ssl3 |
                SecurityProtocolType.Tls | SecurityProtocolType.Tls11)) | SecurityProtocolType.Tls12;
    }

    // Metadata stays on the exact pinned endpoint. Only the download endpoint may
    // redirect to GitHub's HTTPS release storage. No credentials are sent.
    private static void Fetch(string url, bool package, Stream target, Action<int> progress, CancellationToken token)
    {
        var uri = new Uri(url);
        for (int redirects = 0; redirects <= 3; redirects++) {
            var request = (HttpWebRequest)WebRequest.Create(uri);
            request.AllowAutoRedirect = false;
            request.UserAgent = "Prompt-Manager-Windows-Updater";
            request.Timeout = request.ReadWriteTimeout = 20000;
            token.ThrowIfCancellationRequested();
            using (token.Register(request.Abort))
            using (var response = (HttpWebResponse)request.GetResponse()) {
                int status = (int)response.StatusCode;
                if (package && status >= 300 && status < 400) {
                    Uri next;
                    if (!Uri.TryCreate(uri, response.Headers["Location"], out next) ||
                        next.Scheme != "https" || !next.IsDefaultPort || next.UserInfo.Length != 0 ||
                        (next.Host != "release-assets.githubusercontent.com" && next.Host != "objects.githubusercontent.com"))
                        throw new InvalidDataException("更新包下载地址无效。");
                    uri = next;
                    continue;
                }
                if (status != 200) throw new IOException("官方更新服务暂时不可用。");
                long limit = package ? PackageLimit : 1024 * 1024;
                long expected = response.ContentLength;
                if (expected > limit) throw new InvalidDataException("更新文件过大。");
                using (var input = response.GetResponseStream()) {
                    var buffer = new byte[65536];
                    long total = 0;
                    int count, previous = -1;
                    while ((count = input.Read(buffer, 0, buffer.Length)) > 0) {
                        total += count;
                        if (total > limit) throw new InvalidDataException("更新文件过大。");
                        target.Write(buffer, 0, count);
                        if (progress != null && expected > 0) {
                            int percent = (int)Math.Min(99, total * 100 / expected);
                            if (percent != previous) progress(percent);
                            previous = percent;
                        }
                    }
                    if (expected >= 0 && expected != total) throw new EndOfStreamException();
                }
                return;
            }
        }
        throw new IOException("更新下载重定向次数过多。");
    }

    private static string ReadDigest(string endpoint, string tag, CancellationToken token)
    {
        using (var body = new MemoryStream()) {
            Fetch(endpoint, false, body, null, token);
            return Digest(Encoding.UTF8.GetString(body.ToArray()), tag, endpoint == Fallback);
        }
    }

    internal static string Download(string tag, Version current, FileStream output, Action<int> progress, CancellationToken token)
    {
        Newer(tag, current);
        EnableSecureTls();
        string digest = null;
        try { digest = ReadDigest("https://api.github.com/repos/" + Repo + "/releases/tags/" + tag, tag, token); }
        catch (WebException error) {
            using (var response = error.Response as HttpWebResponse) {
                if (response != null && response.StatusCode != HttpStatusCode.Forbidden &&
                    (int)response.StatusCode != 429 && (int)response.StatusCode < 500) throw;
            }
        }
        token.ThrowIfCancellationRequested();
        if (digest == null) digest = ReadDigest(Fallback, tag, token);
        if (digest == null) throw new InvalidDataException("官方发布信息缺少 SHA256。");
        Fetch("https://github.com/" + Repo + "/releases/download/" + tag + "/" + Asset, true, output, progress, token);
        output.Position = 0;
        if (!String.Equals(Sha256(output), digest, StringComparison.OrdinalIgnoreCase))
            throw new InvalidDataException("更新包 SHA256 校验失败。");
        return digest;
    }
}
