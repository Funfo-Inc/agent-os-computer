import Foundation

/// A VM whose app is gone.
///
/// The Mac app stops the VM when it quits. An app that is force-quit, that
/// crashes or that is killed stops nothing: the tool it started lived on with
/// no window and no menu bar icon, holding the folder and this Mac's
/// addresses. The next launch waited 90 seconds for it, gave up, and went on
/// giving up until the Mac was restarted. Two measures:
///
///   1. `up --stop-with <process id>`: the tool stops, exactly as if it had
///      been asked to, when that process ends. The Mac app gives its own id,
///      so a VM never outlives its app. A tool started by hand gives none and
///      runs until it is stopped, as before.
///
///   2. A start that finds the folder held by a tool nobody owns any more
///      (its parent is gone) asks it to stop, and ends it if it has not after
///      a minute. This is for what the first measure cannot reach: a tool
///      from before it, one started by hand and then abandoned, or one that
///      is stuck. Whoever holds the folder writes its process id into the
///      lock file, which is how the next start knows whom to ask.
///
/// A tool whose parent is still there is left alone: that is a second copy
/// of the app opened on the same folder, or a stop that is still under way.
/// Waiting for it, and saying so if it does not go, is still right.
enum LeftOver {
    /// Keeps the watch alive for the life of this process.
    nonisolated(unsafe) static var watch: DispatchSourceProcess?

    /// Stop this process when that one ends. A TERM signal to ourselves, so
    /// it means what a TERM from the app means at every moment: at once
    /// before the VM has started, and a clean stop of the VM after.
    static func stopWith(_ owner: pid_t) {
        guard owner > 1 else { return }
        let stop: @Sendable () -> Void = {
            say("The app that started this is gone: stopping")
            kill(getpid(), SIGTERM)
        }
        // It may have ended before anyone watched.
        if kill(owner, 0) != 0, errno == ESRCH {
            stop()
            return
        }
        // Not the main queue: a start that is waiting for the folder holds it.
        let source = DispatchSource.makeProcessSource(identifier: owner, eventMask: .exit, queue: .global())
        source.setEventHandler(handler: stop)
        source.resume()
        watch = source
    }

    /// Says in the lock file who holds the folder now.
    static func record(holder descriptor: Int32) {
        let text = Array("\(getpid())\n".utf8)
        ftruncate(descriptor, 0)
        _ = pwrite(descriptor, text, text.count, 0)
    }

    /// The tool that holds this folder, when nobody owns it any more.
    static func holding(_ home: Home, lock descriptor: Int32) -> pid_t? {
        var bytes = [UInt8](repeating: 0, count: 32)
        let count = pread(descriptor, &bytes, bytes.count, 0)
        guard count > 0,
              let pid = pid_t(String(decoding: bytes[..<count], as: UTF8.self).trimmingCharacters(in: .whitespacesAndNewlines))
        else { return nil }
        return isLeftOver(pid, home) ? pid : nil
    }

    /// True for a process that is this tool, running `up` on this folder,
    /// with no parent left. The number in the lock file alone is not enough
    /// to send a signal to: the process it named may be long gone and the
    /// number given to another.
    static func isLeftOver(_ pid: pid_t, _ home: Home) -> Bool {
        guard pid > 1, pid != getpid(), parent(of: pid) == 1, let arguments = arguments(of: pid),
              arguments.count >= 2
        else { return false }
        let name = { (path: String) in URL(fileURLWithPath: path).lastPathComponent }
        guard name(arguments[0]) == name(CommandLine.arguments[0]), arguments[1] == "up",
              let index = arguments.firstIndex(of: "--home"), index + 1 < arguments.count
        else { return false }
        let folder = { (path: String) in URL(fileURLWithPath: path, isDirectory: true).resolvingSymlinksInPath().path }
        return folder(arguments[index + 1]) == folder(home.root.path)
    }

    /// The process that started this one: 1 once that process is gone.
    static func parent(of pid: pid_t) -> pid_t? {
        var info = kinfo_proc()
        var size = MemoryLayout<kinfo_proc>.stride
        var name = [CTL_KERN, KERN_PROC, KERN_PROC_PID, pid]
        guard sysctl(&name, 4, &info, &size, nil, 0) == 0, size > 0 else { return nil }
        return info.kp_eproc.e_ppid
    }

    /// What a process was started with. The system keeps it as the number of
    /// arguments, the program's path, some padding, then the arguments.
    static func arguments(of pid: pid_t) -> [String]? {
        var name = [CTL_KERN, KERN_PROCARGS2, pid]
        var size = 0
        guard sysctl(&name, 3, nil, &size, nil, 0) == 0, size > MemoryLayout<Int32>.size else { return nil }
        var bytes = [UInt8](repeating: 0, count: size)
        guard sysctl(&name, 3, &bytes, &size, nil, 0) == 0, size > MemoryLayout<Int32>.size else { return nil }
        let wanted = Int(bytes.withUnsafeBytes { $0.loadUnaligned(as: Int32.self) })
        var index = MemoryLayout<Int32>.size
        while index < size, bytes[index] != 0 { index += 1 }
        while index < size, bytes[index] == 0 { index += 1 }
        var found: [String] = []
        while found.count < wanted, index < size {
            let start = index
            while index < size, bytes[index] != 0 { index += 1 }
            found.append(String(decoding: bytes[start..<index], as: UTF8.self))
            index += 1
        }
        return found.count == wanted ? found : nil
    }
}
