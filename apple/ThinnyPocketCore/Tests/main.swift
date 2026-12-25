// The entry of the tests of ThinnyPocketCore: one executable, no framework of test. It runs
// the suites of the test files, prints one line per file with its counts, and exits by 1
// when at least one check failed.

import Darwin

@main
struct ThinnyPocketCoreTestsMain {
  static func main() async {
    var failures = 0
    failures += await runSuite("GlanceTests.swift") {
      await runGlanceTests()
    }
    failures += await runSuite("GlanceClientTests.swift") {
      await runGlanceClientTests()
    }
    failures += await runSuite("PairingTests.swift") {
      await runPairingTests()
    }
    let counts = gateCounts()
    print("Total: \(counts.checks) checks, \(counts.failures) failed")
    if failures > 0 {
      exit(1)
    }
  }
}
