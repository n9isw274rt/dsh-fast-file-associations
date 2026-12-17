$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)
Add-Type -ReferencedAssemblies System,System.Core,System.Drawing -TypeDefinition @'

using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Imaging;
using System.IO;
using System.Runtime.InteropServices;
using System.Runtime.InteropServices.ComTypes;
using System.Text;

public static class FastAssociations {
  [ComImport, Guid("973810ae-9599-4b88-9e4d-6ee98c9552da"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  public interface IEnumHandlers {
    [PreserveSig] int Next(uint count, out IHandler handler, out uint fetched);
  }
  [ComImport, Guid("f04061ac-1659-4a3f-a954-775aa57fc083"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  public interface IHandler {
    void GetName([MarshalAs(UnmanagedType.LPWStr)] out string name);
    void GetUIName([MarshalAs(UnmanagedType.LPWStr)] out string name);
    void GetIconLocation([MarshalAs(UnmanagedType.LPWStr)] out string path, out int index);
    [PreserveSig] int IsRecommended();
    void MakeDefault([MarshalAs(UnmanagedType.LPWStr)] string description);
    void Invoke(IDataObject data);
    void CreateInvoker(IDataObject data, [MarshalAs(UnmanagedType.Interface)] out object invoker);
  }
  [ComImport, Guid("43826d1e-e718-42ee-bc55-a1e261c37bfe"), InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
  public interface IShellItem {
    void BindToHandler(IntPtr context, ref Guid handler, ref Guid iid, [MarshalAs(UnmanagedType.Interface)] out IDataObject data);
  }
  [DllImport("shell32.dll", CharSet = CharSet.Unicode, PreserveSig = false)]
  static extern void SHAssocEnumHandlers(string extension, uint filter, out IEnumHandlers handlers);
  [DllImport("shell32.dll", CharSet = CharSet.Unicode, PreserveSig = false)]
  static extern void SHCreateItemFromParsingName(string path, IntPtr context, ref Guid iid, out IShellItem item);
  [DllImport("shlwapi.dll", CharSet = CharSet.Unicode)]
  static extern int AssocQueryString(uint flags, uint kind, string association, string extra, StringBuilder output, ref uint size);
  [DllImport("shell32.dll", CharSet = CharSet.Unicode)]
  static extern int SHDefExtractIcon(string path, int index, uint flags, out IntPtr large, out IntPtr small, uint size);
  [DllImport("user32.dll")]
  static extern bool DestroyIcon(IntPtr icon);
  [DllImport("shlwapi.dll", CharSet = CharSet.Unicode)]
  static extern int SHLoadIndirectString(string source, StringBuilder output, uint size, IntPtr reserved);

  [DllImport("shlwapi.dll", PreserveSig = false)]
  static extern void SHCreateThreadRef(IntPtr count, out IntPtr reference);
  [DllImport("shlwapi.dll", PreserveSig = false)]
  static extern void SHSetThreadRef(IntPtr reference);
  [DllImport("shell32.dll")]
  static extern void SHSetInstanceExplorer(IntPtr reference);
  [StructLayout(LayoutKind.Sequential)]
  struct Message {
    public IntPtr window;
    public uint message;
    public UIntPtr wParam;
    public IntPtr lParam;
    public uint time;
    public int x, y;
    public uint reserved;
  }
  [DllImport("user32.dll", SetLastError = true)]
  static extern UIntPtr SetTimer(IntPtr window, UIntPtr id, uint milliseconds, IntPtr callback);
  [DllImport("user32.dll")]
  static extern bool KillTimer(IntPtr window, UIntPtr id);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)]
  static extern int GetMessage(out Message message, IntPtr window, uint min, uint max);
  [DllImport("user32.dll")]
  static extern bool TranslateMessage(ref Message message);
  [DllImport("user32.dll")]
  static extern IntPtr DispatchMessage(ref Message message);

  static readonly object Gate = new object();
  static readonly Dictionary<string, string> ByExtension = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
  static readonly Dictionary<string, string> IconById = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
  static readonly Dictionary<string, string> NameById = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);

  static string Associated(string extension, uint kind) {
    uint size = 0;
    AssocQueryString(0, kind, extension, null, null, ref size);
    if (size == 0) return null;
    var text = new StringBuilder((int)size);
    return AssocQueryString(0, kind, extension, null, text, ref size) == 0 ? text.ToString() : null;
  }

  static string ResolveIndirectIcon(string source) {
    var output = new StringBuilder(1024);
    return SHLoadIndirectString(source, output, (uint)output.Capacity, IntPtr.Zero) == 0 ? output.ToString() : null;
  }

  static string PngFromIconSource(string source, int index) {
    IntPtr large = IntPtr.Zero, small = IntPtr.Zero;
    try {
      if (Path.GetExtension(source).Equals(".png", StringComparison.OrdinalIgnoreCase)) {
        using (var original = Image.FromFile(source))
        using (var resized = new Bitmap(original, new Size(32, 32)))
        using (var stream = new MemoryStream()) {
          resized.Save(stream, ImageFormat.Png);
          return "data:image/png;base64," + Convert.ToBase64String(stream.ToArray());
        }
      }
      if (SHDefExtractIcon(source, index, 0, out large, out small, 32) != 0 || large == IntPtr.Zero) return null;
      using (var image = Icon.FromHandle(large))
      using (var bitmap = image.ToBitmap())
      using (var stream = new MemoryStream()) {
        bitmap.Save(stream, ImageFormat.Png);
        return "data:image/png;base64," + Convert.ToBase64String(stream.ToArray());
      }
    } catch (Exception) {
      return null;
    } finally {
      if (large != IntPtr.Zero) DestroyIcon(large);
      if (small != IntPtr.Zero) DestroyIcon(small);
    }
  }

  // An icon belongs to the application, not to the extension: extract once per handler id.
  static string IconFor(IHandler handler, string id) {
    string cached;
    if (id != null && IconById.TryGetValue(id, out cached)) return cached;
    string source = null; int index = 0;
    string icon = null;
    try { handler.GetIconLocation(out source, out index); } catch (Exception) { }
    if (!String.IsNullOrEmpty(source)) {
      source = Environment.ExpandEnvironmentVariables(source);
      if (source.StartsWith("@{", StringComparison.Ordinal) && source.EndsWith("}", StringComparison.Ordinal)) {
        var resolved = ResolveIndirectIcon(source);
        if (!String.IsNullOrEmpty(resolved)) source = resolved;
      }
      icon = PngFromIconSource(source, index);
    }
    if (icon == null && !String.IsNullOrEmpty(id) && !String.Equals(id, source, StringComparison.OrdinalIgnoreCase))
      icon = PngFromIconSource(id, 0);
    if (id != null) IconById[id] = icon;
    return icon;
  }

  static void AppendString(StringBuilder sb, string text) {
    sb.Append('"');
    if (text != null) {
      foreach (char c in text) {
        switch (c) {
          case '"': sb.Append("\\\""); break;
          case '\\': sb.Append("\\\\"); break;
          case '\n': sb.Append("\\n"); break;
          case '\r': sb.Append("\\r"); break;
          case '\t': sb.Append("\\t"); break;
          default:
            if (c < 0x20) sb.Append("\\u").Append(((int)c).ToString("x4"));
            else sb.Append(c);
            break;
        }
      }
    }
    sb.Append('"');
  }

  public static string ListByExtension(string extension) {
    lock (Gate) {
      string cached;
      if (ByExtension.TryGetValue(extension, out cached)) return cached;
      var executable = Associated(extension, 2);
      var appId = Associated(extension, 21);
      var sb = new StringBuilder(64 * 1024);
      sb.Append('[');
      bool first = true;
      IEnumHandlers handlers;
      SHAssocEnumHandlers(extension, 0, out handlers);
      try {
        while (true) {
          IHandler handler; uint fetched;
          int result = handlers.Next(1, out handler, out fetched);
          if (result != 0 || fetched == 0) break;
          try {
            string id = null, name = null;
            // One broken registration (for example an app-uninstall leftover) can make
            // GetName return E_FAIL for the whole enum; skip that entry, keep the rest.
            try { handler.GetName(out id); } catch (Exception) { continue; }
            string known;
            if (id != null && NameById.TryGetValue(id, out known)) name = known;
            else {
              try { handler.GetUIName(out name); } catch (Exception) { name = id; }
              if (id != null) NameById[id] = name;
            }
            var icon = IconFor(handler, id);
            bool isDefault = String.Equals(id, executable, StringComparison.OrdinalIgnoreCase)
              || String.Equals(id, appId, StringComparison.OrdinalIgnoreCase);
            if (!first) sb.Append(',');
            first = false;
            sb.Append("{\"id\":");
            AppendString(sb, id);
            sb.Append(",\"name\":");
            AppendString(sb, name);
            sb.Append(",\"icon\":");
            if (icon == null) sb.Append("null"); else AppendString(sb, icon);
            sb.Append(",\"default\":").Append(isDefault ? "true" : "false");
            sb.Append('}');
          } finally { Marshal.FinalReleaseComObject(handler); }
        }
      } finally { Marshal.FinalReleaseComObject(handlers); }
      sb.Append(']');
      var json = sb.ToString();
      ByExtension[extension] = json;
      return json;
    }
  }

  // Launch through the Shell exactly as the built-in path does: the registered handler receives
  // the file's data object, so packaged apps, DDE handoffs and command templates all behave.
  public static string Open(string path, string application) {
    bool opened = false;
    lock (Gate) {
      IEnumHandlers handlers;
      SHAssocEnumHandlers(Path.GetExtension(path), 0, out handlers);
      try {
        while (true) {
          IHandler handler; uint fetched;
          int result = handlers.Next(1, out handler, out fetched);
          if (result != 0 || fetched == 0) break;
          try {
            string id = null;
            try { handler.GetName(out id); } catch (Exception) { continue; }
            if (!String.Equals(id, application, StringComparison.OrdinalIgnoreCase)) continue;
            var iid = typeof(IShellItem).GUID;
            IShellItem item;
            SHCreateItemFromParsingName(path, IntPtr.Zero, ref iid, out item);
            IDataObject data = null;
            try {
              var bhid = new Guid("b8c0bd9f-ed24-455c-83e6-d5390c4fe8c4");
              var dataIid = typeof(IDataObject).GUID;
              item.BindToHandler(IntPtr.Zero, ref bhid, ref dataIid, out data);
              WithShellLifetime(delegate { handler.Invoke(data); });
              opened = true;
            } finally {
              if (data != null) Marshal.FinalReleaseComObject(data);
              Marshal.FinalReleaseComObject(item);
            }
          } finally { Marshal.FinalReleaseComObject(handler); }
          if (opened) break;
        }
      } finally { Marshal.FinalReleaseComObject(handlers); }
    }
    return opened ? "{\"opened\":true}" : "{\"opened\":false,\"error\":\"Application is not registered for this file\"}";
  }

  // Shell handlers may return before their asynchronous launch work releases the host; the shared
  // Shell reference owns that lifetime, and the STA message pump observes it.
  static void WithShellLifetime(Action action) {
    IntPtr count = Marshal.AllocHGlobal(sizeof(int));
    IntPtr reference = IntPtr.Zero;
    try {
      Marshal.WriteInt32(count, 0);
      SHCreateThreadRef(count, out reference);
      SHSetThreadRef(reference);
      SHSetInstanceExplorer(reference);
      int owned = Marshal.ReadInt32(count);
      try { action(); }
      finally {
        if (Marshal.ReadInt32(count) > owned) {
          UIntPtr timer = SetTimer(IntPtr.Zero, UIntPtr.Zero, 10, IntPtr.Zero);
          try {
            while (Marshal.ReadInt32(count) > owned) {
              Message message;
              if (GetMessage(out message, IntPtr.Zero, 0, 0) <= 0) break;
              TranslateMessage(ref message);
              DispatchMessage(ref message);
            }
          } finally { KillTimer(IntPtr.Zero, timer); }
        }
      }
    } finally {
      SHSetInstanceExplorer(IntPtr.Zero);
      SHSetThreadRef(IntPtr.Zero);
      if (reference != IntPtr.Zero) Marshal.Release(reference);
      Marshal.FreeHGlobal(count);
    }
  }

  // Drop one extension (associations changed) while keeping every application's icon and name.
  public static void Invalidate(string extension) {
    lock (Gate) { ByExtension.Remove(extension); }
  }

  public static void Clear() {
    lock (Gate) { ByExtension.Clear(); IconById.Clear(); NameById.Clear(); }
  }

  public static string Stats() {
    lock (Gate) {
      return "{\"extensions\":" + ByExtension.Count + ",\"icons\":" + IconById.Count + ",\"names\":" + NameById.Count + "}";
    }
  }
}
'@

# One request per stdin line, one JSON answer per stdout line, in order.
$stdout = [Console]::Out
$stdout.WriteLine('{"ready":true}')
$stdout.Flush()
while ($true) {
  $line = [Console]::In.ReadLine()
  if ($null -eq $line) { break }
  $line = $line.Trim()
  if ($line.Length -eq 0) { continue }
  try {
    if ($line -eq 'C') {
      [FastAssociations]::Clear()
      $answer = '{"cleared":true}'
    } elseif ($line -eq 'S') {
      $answer = [FastAssociations]::Stats()
    } elseif ($line.StartsWith('L ')) {
      $answer = [FastAssociations]::ListByExtension($line.Substring(2).Trim())
    } elseif ($line.StartsWith('R ')) {
      $extension = $line.Substring(2).Trim()
      [FastAssociations]::Invalidate($extension)
      $answer = [FastAssociations]::ListByExtension($extension)
    } elseif ($line.StartsWith('O ')) {
      # O <base64 path> <base64 application>
      $parts = $line.Substring(2).Split(' ')
      $target = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($parts[0]))
      $application = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($parts[1]))
      $answer = [FastAssociations]::Open($target, $application)
    } else {
      $answer = '{"error":"unknown command"}'
    }
  } catch {
    $message = [string]$_.Exception.Message
    $message = $message.Replace('\', '\\').Replace('"', '\"').Replace("`r", ' ').Replace("`n", ' ')
    $answer = '{"error":"' + $message + '"}'
  }
  $stdout.WriteLine($answer)
  $stdout.Flush()
}
