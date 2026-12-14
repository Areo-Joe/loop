// Learn more about moon.mod configuration:
// https://docs.moonbitlang.com/en/latest/toolchain/moon/module.html
//
// To add a dependency, run this command in your terminal:
//   moon add moonbitlang/x
//
// Or manually declare it in `import`, for example:
// import {
//   "moonbitlang/x@0.4.6",
// }

name = "Areo-Joe/loop"

version = "0.2.0"

readme = "README.mbt.md"

repository = "https://github.com/Areo-Joe/loop"

license = "MIT"

keywords = [ "gif", "animation", "cli", "moonx" ]

preferred_target = "native"

description = "Find visually matching GIF frames and export seamlessly looping clips."

import {
  "moonbitlang/x@0.5.10",
  "bobzhang/images@0.1.1",
}
