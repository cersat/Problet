// Портативный веб-установщик Problet для Windows. Маленький exe: скачивает портативную сборку (zip), распаковывает её в папку Problet рядом с собой,
// кладёт в неё portable.txt (данные браузера будут храниться в папке data рядом, без записи в профиль пользователя) и запускает браузер.
// Если папка Problet уже есть, просто запускает браузер: обновляется он сам.
//   Problet-web-portable.exe [stable|beta]   — stable по умолчанию; если в имени файла есть «beta» (так сайт называет файл из потока beta), то beta
// Собирается csc.exe из .NET Framework 4 (C# 5), поэтому без новых возможностей языка.
using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.IO.Compression;
using System.Net;
using System.Text.RegularExpressions;
using System.Threading;
using System.Windows.Forms;

static class WebPortable
{
	static bool ru = System.Globalization.CultureInfo.CurrentUICulture.TwoLetterISOLanguageName == "ru";
	static Form form;
	static Label label;
	static ProgressBar bar;
	static volatile bool cancelled;
	static string zipFile = "";
	static string channel = "stable";

	static string T(string russian, string english)
	{
		return ru ? russian : english;
	}

	[STAThread]
	static void Main(string[] args)
	{
		string self = System.Reflection.Assembly.GetEntryAssembly().Location;
		string dir = Path.GetDirectoryName(self);
		if (args.Length > 0 && (args[0] == "stable" || args[0] == "beta")) channel = args[0];
		else if (Path.GetFileName(self).ToLowerInvariant().Contains("beta")) channel = "beta";
		string app = Path.Combine(dir, "Problet");
		if (File.Exists(Path.Combine(app, "Problet.exe"))) {
			Start(app);
			return;
		}
		try {
			ServicePointManager.SecurityProtocol = (SecurityProtocolType)(3072 | 12288); // TLS 1.2 и 1.3
		} catch (Exception) {
			ServicePointManager.SecurityProtocol = (SecurityProtocolType)3072;
		}
		Application.EnableVisualStyles();
		form = new Form();
		form.Text = "Problet";
		form.ClientSize = new Size(420, 120);
		form.FormBorderStyle = FormBorderStyle.FixedDialog;
		form.MaximizeBox = false;
		form.StartPosition = FormStartPosition.CenterScreen;
		label = new Label();
		label.Text = T("Подготовка…", "Preparing…");
		label.SetBounds(16, 14, 388, 20);
		bar = new ProgressBar();
		bar.SetBounds(16, 40, 388, 22);
		bar.Maximum = 1000;
		Button cancel = new Button();
		cancel.Text = T("Отмена", "Cancel");
		cancel.SetBounds(329, 76, 75, 28);
		cancel.Click += delegate { form.Close(); };
		form.Controls.Add(label);
		form.Controls.Add(bar);
		form.Controls.Add(cancel);
		form.FormClosing += delegate { cancelled = true; };
		Thread worker = new Thread(delegate () { Work(dir, app); });
		worker.IsBackground = true;
		form.Shown += delegate { worker.Start(); };
		Application.Run(form);
		try {
			if (zipFile.Length > 0) File.Delete(zipFile);
		} catch (Exception) { }
	}

	static void Say(string text, int permille)
	{
		if (form.IsDisposed) return;
		form.BeginInvoke((MethodInvoker)delegate {
			label.Text = text;
			if (permille >= 0) bar.Value = Math.Min(1000, permille);
		});
	}

	static void Fail(string text)
	{
		if (cancelled || form.IsDisposed) return;
		form.BeginInvoke((MethodInvoker)delegate {
			MessageBox.Show(form, text, "Problet", MessageBoxButtons.OK, MessageBoxIcon.Error);
			form.Close();
		});
	}

	static string Get(string url)
	{
		HttpWebRequest rq = (HttpWebRequest)WebRequest.Create(url);
		rq.UserAgent = "Problet-web-installer";
		rq.Timeout = 20000;
		using (WebResponse rs = rq.GetResponse())
		using (StreamReader r = new StreamReader(rs.GetResponseStream()))
			return r.ReadToEnd();
	}

	// Адрес zip с портативной сборкой: список файлов потока на сайте, а для beta ещё и релиз latest на GitHub, если сайт не отвечает
	static string FindZip()
	{
		string site = Environment.GetEnvironmentVariable("PROBLET_SITE");
		if (string.IsNullOrEmpty(site)) site = "https://problet.dar-site.uk";
		site = site.TrimEnd('/') + "/download/" + channel;
		try {
			Match m = Regex.Match(Get(site), "\"name\": *\"([^\"]*-win-x64\\.zip)\"");
			if (m.Success) return site + "/" + Uri.EscapeDataString(m.Groups[1].Value);
		} catch (Exception) { }
		if (channel == "beta") {
			try {
				Match m = Regex.Match(Get("https://api.github.com/repos/cersat/Problet/releases/tags/latest"), "\"browser_download_url\": *\"([^\"]*-win-x64\\.zip)\"");
				if (m.Success) return m.Groups[1].Value;
			} catch (Exception) { }
		}
		return "";
	}

	static void Work(string dir, string app)
	{
		try {
			Say(T("Ищу последнюю версию…", "Looking for the latest version…"), 0);
			string url = FindZip();
			if (url.Length == 0) {
				Fail(T("Не удалось найти файл Problet (" + channel + "): сайт не отвечает.", "Could not find the Problet file (" + channel + "): the site does not respond."));
				return;
			}
			zipFile = Path.Combine(Path.GetTempPath(), "Problet-web-" + Guid.NewGuid().ToString("N") + ".zip");
			HttpWebRequest rq = (HttpWebRequest)WebRequest.Create(url);
			rq.UserAgent = "Problet-web-installer";
			using (WebResponse rs = rq.GetResponse())
			using (Stream src = rs.GetResponseStream())
			using (FileStream dst = File.Create(zipFile)) {
				long total = rs.ContentLength;
				long done = 0;
				byte[] buf = new byte[65536];
				int n;
				while ((n = src.Read(buf, 0, buf.Length)) > 0) {
					if (cancelled) return;
					dst.Write(buf, 0, n);
					done += n;
					string mb = (done / 1048576) + (total > 0 ? " / " + (total / 1048576) : "") + T(" МБ", " MB");
					Say(T("Скачиваю Problet: ", "Downloading Problet: ") + mb, total > 0 ? (int)(done * 900 / total) : -1);
				}
				if (total > 0 && done != total) throw new IOException(T("Файл скачался не полностью", "The file was not downloaded completely"));
			}
			if (cancelled) return;
			Say(T("Распаковываю…", "Unpacking…"), 920);
			string part = app + ".part";
			if (Directory.Exists(part)) Directory.Delete(part, true);
			ZipFile.ExtractToDirectory(zipFile, part);
			// Сборка лежит в корне архива; если в нём одна папка, берём её содержимое
			string root = part;
			if (!File.Exists(Path.Combine(root, "Problet.exe"))) {
				string[] subs = Directory.GetDirectories(part);
				if (subs.Length == 1 && File.Exists(Path.Combine(subs[0], "Problet.exe"))) root = subs[0];
				else throw new IOException(T("В архиве нет Problet.exe", "There is no Problet.exe in the archive"));
			}
			File.WriteAllText(Path.Combine(root, "portable.txt"), "");
			Directory.Move(root, app);
			if (root != part) Directory.Delete(part, true);
			Say(T("Запускаю…", "Starting…"), 1000);
			form.BeginInvoke((MethodInvoker)delegate {
				Start(app);
				form.Close();
			});
		} catch (Exception e) {
			Fail(T("Установка не удалась: ", "Installation failed: ") + e.Message);
		}
	}

	static void Start(string app)
	{
		ProcessStartInfo info = new ProcessStartInfo(Path.Combine(app, "Problet.exe"));
		info.WorkingDirectory = app;
		info.UseShellExecute = false;
		Process.Start(info);
	}
}
