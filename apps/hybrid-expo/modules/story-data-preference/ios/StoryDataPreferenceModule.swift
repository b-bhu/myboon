import ExpoModulesCore
import Network

public final class StoryDataPreferenceModule: Module {
  private var monitor: NWPathMonitor?

  public func definition() -> ModuleDefinition {
    Name("StoryDataPreference")
    Events("onDataPreference")
    OnStartObserving {
      let pathMonitor = NWPathMonitor()
      self.monitor = pathMonitor
      pathMonitor.pathUpdateHandler = { [weak self, weak pathMonitor] path in
        guard let self, let pathMonitor, self.monitor === pathMonitor else { return }
        self.sendEvent("onDataPreference", ["reduced": path.isConstrained || path.status != .satisfied])
      }
      pathMonitor.start(queue: .main)
    }
    OnStopObserving {
      self.monitor?.cancel()
      self.monitor = nil
    }
    OnDestroy {
      self.monitor?.cancel()
    }
  }
}
