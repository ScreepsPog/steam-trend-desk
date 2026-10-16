/**
 * Built-in lookup of well-known Unreal Engine build and crash errors, used by the /ue log helper.
 * Plain data, no AI calls. Keep entries to errors whose causes are well established; each lists
 * the usual causes and what to try, most likely first.
 */

export interface KnownIssue {
  id: string;
  /** Short label shown on the card, e.g. "LNK2019" or "Access violation". */
  code: string;
  title: string;
  /** Tested against each log line. */
  match: RegExp;
  causes: string[];
  tryThis: string[];
}

export const KNOWN_ISSUES: KnownIssue[] = [
  // ---- Linker (MSVC) ----
  {
    id: "lnk2019",
    code: "LNK2019",
    title: "Unresolved external symbol",
    match: /\bLNK2019\b/,
    causes: [
      "The module that defines the symbol isn't listed in your Build.cs dependencies.",
      "The class or function isn't exported from its module (missing MYMODULE_API on the declaration).",
      "A function is declared in a header but never defined in a .cpp (or the signature differs).",
    ],
    tryThis: [
      "Find which module the type lives in (the engine API docs list the module) and add it to PublicDependencyModuleNames or PrivateDependencyModuleNames.",
      "For your own modules, add the MODULE_API macro to the class or function declaration.",
      "Check that the definition's signature matches the declaration exactly, including const and the class scope.",
    ],
  },
  {
    id: "lnk2001",
    code: "LNK2001",
    title: "Unresolved external symbol",
    match: /\bLNK2001\b/,
    causes: [
      "Same family as LNK2019: a missing module dependency or a missing export macro.",
      "A static member variable is declared in the class but never defined in a .cpp.",
      "A UFUNCTION with BlueprintNativeEvent or Server/Client RPC is missing its _Implementation (or _Validate) body.",
    ],
    tryThis: [
      "Add the defining module to Build.cs, or add MODULE_API to the declaration.",
      "Define static members once in a .cpp.",
      "For BlueprintNativeEvent and RPCs, implement FuncName_Implementation (and FuncName_Validate when WithValidation is set).",
    ],
  },
  {
    id: "lnk2005",
    code: "LNK2005",
    title: "Symbol already defined",
    match: /\bLNK2005\b/,
    causes: [
      "A non-inline function or global variable is defined in a header included by more than one .cpp.",
      "The same .cpp is compiled twice (e.g. a copy left in another folder of the module).",
    ],
    tryThis: ["Move the definition into a .cpp, or mark it inline (or static for file-local helpers).", "Look for duplicate source files in the module."],
  },
  {
    id: "lnk1120",
    code: "LNK1120",
    title: "N unresolved externals",
    match: /\bLNK1120\b/,
    causes: ["A summary line: the real errors are the LNK2019 / LNK2001 lines just before it."],
    tryThis: ["Fix the LNK2019 / LNK2001 errors listed above; this one goes away with them."],
  },
  {
    id: "lnk1104",
    code: "LNK1104",
    title: "Cannot open file",
    match: /\bLNK1104\b/,
    causes: [
      "The output .dll or .exe is locked because the editor or game is still running (often with Live Coding on).",
      "Antivirus or a sync tool (OneDrive, Dropbox) is holding the file.",
      "A library path in Build.cs points to a file that doesn't exist.",
    ],
    tryThis: [
      "Close the editor and any running game, then build again; or use Live Coding (Ctrl+Alt+F11) from inside the editor instead.",
      "Keep the project out of synced folders, or exclude Binaries/ and Intermediate/ from scanning.",
    ],
  },
  {
    id: "livecoding",
    code: "Live Coding",
    title: "Build blocked by Live Coding",
    match: /Unable to build while Live Coding is active/i,
    causes: ["The editor is open with Live Coding enabled, so an IDE build can't replace the module DLLs."],
    tryThis: ["Close the editor and build from the IDE, or press Ctrl+Alt+F11 in the editor to compile with Live Coding."],
  },

  // ---- Compiler (MSVC) ----
  {
    id: "c1083",
    code: "C1083",
    title: "Cannot open include file",
    match: /\bC1083\b/,
    causes: [
      "The header's module isn't in your Build.cs dependencies, so its include path isn't added.",
      "The include path is wrong for this engine version (headers move between versions).",
      "A plugin that provides the header isn't enabled.",
    ],
    tryThis: [
      "Add the module that owns the header to Build.cs; the API docs show the module and the exact include path.",
      "Enable the plugin in the .uproject, then regenerate project files.",
    ],
  },
  {
    id: "c2065",
    code: "C2065",
    title: "Undeclared identifier",
    match: /\bC2065\b/,
    causes: ["A missing #include for the type or function.", "A typo, or a name that was renamed in this engine version."],
    tryThis: ["Include the header that declares it (IWYU: include what you use in each file).", "Check the spelling and the engine version's API docs."],
  },
  {
    id: "c2027",
    code: "C2027",
    title: "Use of undefined type",
    match: /\bC2027\b/,
    causes: ["The type is only forward-declared (class UFoo;) where its members are used."],
    tryThis: ["Include the full header in the .cpp that calls into the type; keep the forward declaration in the header."],
  },
  {
    id: "c2039",
    code: "C2039",
    title: "Not a member",
    match: /\bC2039\b/,
    causes: ["The member doesn't exist on that type in this engine version (renamed or deprecated and removed).", "The full class definition isn't included."],
    tryThis: ["Check the class in the API docs for this engine version.", "Include the class's header."],
  },
  {
    id: "c2664",
    code: "C2664",
    title: "Cannot convert argument",
    match: /\bC2664\b/,
    causes: [
      "Argument types don't match the function signature (e.g. FString vs FName vs FText, raw pointer vs TObjectPtr, const mismatch).",
      "A delegate is bound to a function whose signature doesn't match the delegate.",
    ],
    tryThis: ["Compare the call with the declaration and convert explicitly (FName(*Str), FText::FromString, etc.).", "Match the bound function's parameters to the delegate declaration exactly."],
  },
  {
    id: "c2248",
    code: "C2248",
    title: "Cannot access private or protected member",
    match: /\bC2248\b/,
    causes: ["Calling a private or protected member from outside the class.", "Copying a type whose copy constructor is deleted or private."],
    tryThis: ["Use the public getter or setter, or move the call into the class.", "Pass by reference or pointer instead of copying."],
  },
  {
    id: "c4430",
    code: "C4430",
    title: "Missing type specifier",
    match: /\bC4430\b/,
    causes: ["A type used in a declaration isn't known at that point, usually a missing #include or forward declaration.", "A macro or UPROPERTY line above it has a syntax error."],
    tryThis: ["Include or forward-declare the type before it's used.", "Check the line just above the reported one."],
  },
  {
    id: "msb3073",
    code: "MSB3073",
    title: "Build command exited with an error code",
    match: /\bMSB3073\b/,
    causes: ["Visual Studio's wrapper around UnrealBuildTool: the build itself failed."],
    tryThis: ["Ignore this line and look in the Output window (not the Error List) for the first real error above it."],
  },

  // ---- UnrealHeaderTool / UnrealBuildTool ----
  {
    id: "generated-h-order",
    code: "UHT",
    title: ".generated.h must be the last include",
    match: /\.generated\.h.*(last #include|should always be the last)|#include found after \.generated\.h/i,
    causes: ["An #include was added below the .generated.h include in a header."],
    tryThis: ["Move the .generated.h include so it's the last #include in that header."],
  },
  {
    id: "uht-missing-type",
    code: "UHT",
    title: "UHT can't find a type",
    match: /Unable to find '(class|struct|enum|delegate)'|Unrecognized type '/i,
    causes: [
      "A UPROPERTY or UFUNCTION uses a type that isn't a reflected UCLASS, USTRUCT or UENUM.",
      "The type comes from a module not listed in Build.cs.",
    ],
    tryThis: ["Make the type reflected (or remove the UPROPERTY), and add its module to Build.cs."],
  },
  {
    id: "missing-modules",
    code: "Modules",
    title: "Modules missing or built with a different engine version",
    match: /modules are missing or built with a different engine version|could not be (found|loaded)\. .*module/i,
    causes: ["The project's C++ modules haven't been compiled for this engine version, or the build failed."],
    tryThis: [
      "Open the .sln and build the Editor target (Development Editor, Win64) to see the real error.",
      "If it still fails, delete Binaries/ and Intermediate/, regenerate project files and build again.",
    ],
  },
  {
    id: "game-module-load",
    code: "Module",
    title: "Game module could not be loaded",
    match: /The game module '[^']+' could not be loaded/i,
    causes: ["The module DLL is missing or was built for another engine version.", "A DLL it depends on (third-party library) isn't next to it or on the path."],
    tryThis: ["Rebuild the Editor target from the IDE.", "For third-party DLLs, add them as RuntimeDependencies in Build.cs so they're staged."],
  },
  {
    id: "plugin-missing",
    code: "Plugin",
    title: "Required plugin not found",
    match: /requires the '[^']+' plugin, which could not be found|Unable to find plugin '/i,
    causes: ["The .uproject (or another plugin) references a plugin that isn't installed for this engine version."],
    tryThis: ["Install the plugin (Fab / Epic launcher) for this engine version, or remove its entry from the .uproject Plugins list."],
  },
  {
    id: "sdk",
    code: "SDK",
    title: "Toolchain or SDK not found",
    match: /(Visual Studio|MSVC|Windows SDK|toolchain).{0,60}(not (found|installed)|could not be found)|is not a valid platform to build/i,
    causes: ["Visual Studio is missing the C++ workload, the matching MSVC toolset, or a Windows SDK this engine version expects."],
    tryThis: ["In the Visual Studio Installer, add 'Desktop development with C++' and 'Game development with C++', plus the MSVC and Windows SDK versions in the engine's release notes."],
  },

  // ---- Packaging / cooking ----
  {
    id: "automation-exit",
    code: "UAT",
    title: "AutomationTool exited with an error",
    match: /AutomationTool exiting with ExitCode=(?!0\b)\d+/,
    causes: ["A summary line: packaging stopped because an earlier step (build, cook or stage) failed."],
    tryThis: ["Scroll up to the first 'Error:' line; the cook log (LogCook / LogInit) usually names the asset or step."],
  },
  {
    id: "cook-failure",
    code: "Cook",
    title: "Cook failed",
    match: /Unknown Cook Failure|Cook failed|LogCook: Error:/i,
    causes: [
      "An asset failed to load or save, often a Blueprint that doesn't compile or references a deleted asset.",
      "Leftover redirectors after moving or renaming assets.",
    ],
    tryThis: [
      "Find the first LogCook / LogBlueprint error and open that asset.",
      "Right-click the Content folder and choose Fix Up Redirectors, then resave.",
    ],
  },
  {
    id: "missing-package",
    code: "Asset",
    title: "Missing asset or package",
    match: /(Failed to load|Couldn't find file for package|Can't find file for asset)/i,
    causes: ["An asset was moved, renamed or deleted outside the editor, or a redirector was removed.", "A hard-coded path in C++ or config points to an old location."],
    tryThis: ["Fix Up Redirectors on the folders involved, and search the project for the old path."],
  },
  {
    id: "missing-binary",
    code: "Package",
    title: "Missing game binary",
    match: /Missing (UE4Game|UnrealGame) binary|Couldn't find the executable to stage/i,
    causes: ["The game target for this configuration hasn't been built (code projects need it before packaging)."],
    tryThis: ["Build the game target (e.g. Development or Shipping, Win64, not Editor) in the IDE, then package again."],
  },

  // ---- Runtime crashes ----
  {
    id: "access-violation-null",
    code: "Access violation",
    title: "Null pointer read or write",
    match: /EXCEPTION_ACCESS_VIOLATION (reading|writing) address 0x0{8,}[0-9a-f]{0,5}\b/i,
    causes: [
      "Code used a pointer that was null; a small non-zero address means it read a member of a null object.",
      "A UObject pointer that isn't a UPROPERTY was garbage collected and reused.",
    ],
    tryThis: [
      "Open the first callstack frame in your own module; check the pointer with IsValid() before using it.",
      "Mark UObject members as UPROPERTY() (or TObjectPtr) so the garbage collector keeps them alive.",
    ],
  },
  {
    id: "access-violation",
    code: "Access violation",
    title: "Memory access violation",
    match: /EXCEPTION_ACCESS_VIOLATION|Unhandled Exception: EXCEPTION_/i,
    causes: ["Use of a dangling pointer (object destroyed or garbage collected).", "An array index out of range or memory corruption."],
    tryThis: ["Read the callstack from the top and open the first frame in your code.", "Run a Debug or DebugGame build in the IDE to break at the crash."],
  },
  {
    id: "assertion",
    code: "check()",
    title: "Assertion failed",
    match: /Assertion failed:/i,
    causes: ["A check() or checkf() condition was false; the message names the condition, file and line."],
    tryThis: ["Open the file and line given in the message; the condition shows which assumption broke.", "Look at the callstack frames below it to see who called with bad data."],
  },
  {
    id: "ensure",
    code: "ensure()",
    title: "Ensure condition failed",
    match: /Ensure condition failed:/i,
    causes: ["An ensure() was false. Not a crash by itself, but often the first sign of the real problem."],
    tryThis: ["Open the file and line in the message; fix this first if a crash follows."],
  },
  {
    id: "pure-virtual",
    code: "Pure virtual",
    title: "Pure virtual function called",
    match: /Pure virtual function (being )?called/i,
    causes: ["A virtual function was called on an object being destroyed, or from a constructor or destructor."],
    tryThis: ["Move the call out of the constructor (use BeginPlay or PostInitializeComponents), and check the object isn't pending kill."],
  },
  {
    id: "gpu-crash",
    code: "GPU",
    title: "GPU crash or device removed",
    match: /D3D Device (Removed|Lost)|GPU crashed|DXGI_ERROR_DEVICE_(REMOVED|HUNG|RESET)|VK_ERROR_DEVICE_LOST/i,
    causes: ["The GPU driver reset (timeout) under heavy load, an unstable overclock, or a driver bug.", "A shader or rendering feature hit a driver issue."],
    tryThis: [
      "Update the GPU driver and remove any overclock.",
      "Try -dx11 or -vulkan on the command line to compare RHIs; -d3ddebug gives more detail.",
      "Lower scalability settings to see if it's load-related.",
    ],
  },
  {
    id: "vram",
    code: "VRAM",
    title: "Out of video memory",
    match: /Out of video memory/i,
    causes: ["Textures, render targets and Nanite/Lumen data exceed the GPU's memory."],
    tryThis: ["Lower texture quality or the streaming pool size, and check stat streaming / memreport for the largest users."],
  },
  {
    id: "oom",
    code: "Memory",
    title: "Ran out of memory",
    match: /Ran out of memory allocating|Out of memory/i,
    causes: ["The process ran out of RAM or page file, often during cooking, lighting builds or shader compiles."],
    tryThis: ["Increase the Windows page file, close other apps, or reduce parallel shader compile workers."],
  },

  // ---- Blueprint runtime ----
  {
    id: "accessed-none",
    code: "Blueprint",
    title: "Accessed None",
    match: /Accessed None trying to read property/i,
    causes: ["A Blueprint used an object reference that was empty (not set yet, destroyed, or a failed cast)."],
    tryThis: ["The message names the variable and node; add an IsValid check or make sure it's set before use (e.g. after BeginPlay)."],
  },
  {
    id: "infinite-loop",
    code: "Blueprint",
    title: "Infinite loop detected",
    match: /Infinite (script recursion|loop detected)/i,
    causes: ["A Blueprint loop ran past the maximum iteration count, or functions call each other endlessly."],
    tryThis: [
      "Check the loop's exit condition; for genuinely long loops, spread the work over frames.",
      "The limit is Project Settings > Engine > General Settings > Maximum Loop Iteration Count.",
    ],
  },
];

/** Engine classes whose module people most often forget in Build.cs (for unresolved-symbol hints). */
export const MODULE_HINTS: { match: RegExp; module: string }[] = [
  { match: /\b[UF]?(UserWidget|WidgetComponent|WidgetBlueprintLibrary|WidgetTree)\b/, module: "UMG" },
  { match: /\bU?EnhancedInput|\bUInputMappingContext\b|\bUInputAction\b/, module: "EnhancedInput" },
  { match: /\bAAIController\b|\bUBehaviorTree|\bUBlackboard|\bUAIPerception/, module: "AIModule" },
  { match: /\bUNavigationSystemV1\b/, module: "NavigationSystem" },
  { match: /\bFGameplayTag|\bUGameplayTagsManager\b/, module: "GameplayTags" },
  { match: /\bUAbilitySystemComponent\b|\bUGameplayAbility\b|\bUAttributeSet\b/, module: "GameplayAbilities" },
  { match: /\bUNiagara|\bFNiagara/, module: "Niagara" },
  { match: /\bFJsonObject\b|\bFJsonSerializer\b/, module: "Json" },
  { match: /\bFHttpModule\b|\bIHttpRequest\b/, module: "HTTP" },
  { match: /\bUProceduralMeshComponent\b/, module: "ProceduralMeshComponent" },
  { match: /\bUCommonActivatableWidget\b|\bUCommonUserWidget\b/, module: "CommonUI" },
  { match: /\bUChaosVehicleMovementComponent\b|\bUChaosWheeledVehicleMovementComponent\b/, module: "ChaosVehicles" },
];
