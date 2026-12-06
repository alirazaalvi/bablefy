using Bablefy;
Environment.SetEnvironmentVariable("BABLEFY_URL", null);
foreach (var mode in new[] { "self-hosted", "" }) {
    Environment.SetEnvironmentVariable("BABLEFY_DEPLOYMENT_MODE", mode);
    try { using var client = new BablefyClient(apiKey: "lk_test"); Console.Error.WriteLine("Expected explicit destination error"); return 1; }
    catch (ArgumentException e) when (e.Message.Contains("explicit destination")) { }
}
Environment.SetEnvironmentVariable("BABLEFY_DEPLOYMENT_MODE", "hosted");
using var hosted = new BablefyClient(apiKey: "lk_test");
foreach (var url in new[] { "http://remote.example", "https://user:secret@example.com" }) {
    try { using var bad = new BablefyClient(apiKey: "lk_test", baseUrl: url); Console.Error.WriteLine("Expected unsafe destination rejection"); return 1; }
    catch (ArgumentException e) when (!e.Message.Contains("secret")) { }
}
Console.WriteLine("Destination guards passed"); return 0;
