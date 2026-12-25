import Foundation
import WidgetKit

// The shell is built by clang, and WidgetCenter has no Objective-C interface in the Command
// Line Tools SDK: this small helper is compiled by swiftc into an object the shell links. The
// build script omits the object when swiftc is missing, and the call site of WidgetGlance.m
// then finds the weak symbol nil and skips the reload.
@_cdecl("thinny_widget_reload_timelines")
public func thinnyWidgetReloadTimelines() {
  WidgetCenter.shared.reloadTimelines(ofKind: "ThinnyGlance")
}
