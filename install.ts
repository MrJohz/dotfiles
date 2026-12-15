import * as toml from "jsr:@std/toml";
import * as z from "jsr:@zod/zod";
import { deepMerge } from "jsr:@cross/deepmerge";
import type { Mise, Vars1 } from "./mise-schema.d.ts";

/**
 * Hetzner storage boxes speak SSH on port 23, not 22.
 *
 * This is the only definition. It reaches ssh via the config template, and
 * everything else talks to the `storagebox` alias so it inherits the port from
 * there — a second copy is what silently broke backups once already.
 */
const BACKUP_PORT = "23";

function hostname(config: Config): Mise {
  return {
    vars: { hostname: config.vars.hostname },
    bootstrap: {
      files: {
        "/etc/hostname": {
          mode: "0644",
          owner: "root",
          group: "root",
          content: config.vars.hostname + "\n",
        },
      },
      hooks: {
        final: {
          run: ['sudo hostnamectl set-hostname "$(cat /etc/hostname)"'],
        },
      },
    },
  };
}

function environment(): Mise {
  return {
    dotfiles: {
      "~/.config/environment.d": {
        source: "environment.d",
        mode: "symlink-each",
      },
    },
  };
}

function fish(): Mise {
  return {
    bootstrap: {
      hooks: { final: { run: ['sudo usermod -s /usr/bin/fish "$USER"'] } },
    },
    dotfiles: {
      "~/.config/fish/conf.d": { source: "fish/conf.d", mode: "symlink-each" },
      "~/.config/fish/functions": {
        source: "fish/functions",
        mode: "symlink-each",
      },
    },
  };
}

function git(config: Config): Mise {
  const vars = {} as Vars1;
  if (config.vars.git_email) vars["git_email"] = config.vars.git_email;
  return {
    vars,
    dotfiles: {
      "~/.config/git/config": { source: "git/config.tmpl", mode: "template" },
      "~/.config/git/ignore": "git/ignore",
    },
  };
}

function ssh(): Mise {
  return { dotfiles: { "~/.ssh/config": "ssh/config" } };
}

function tools(): Mise {
  return {
    dotfiles: {
      "~/.config/jj/config.toml": "tools/jj/config.toml",
      "~/.config/helix": "tools/helix",
      "~/.var/app/app.liten.Gram/config/gram": "tools/gram",
      "~/.config/zellij/config.kdl": "tools/zellij/config.kdl",
      "~/.claude/CLAUDE.md": "claude/CLAUDE.md",
      "~/.config/mise/conf.d/tools.toml": "tools/mise-tools.toml",
      "~/.config/fish/conf.d/zoxide.fish": "tools/zoxide/config.fish",
    },
  };
}

// [An LLM generated the comments in the fonts() function below.]
/**
 * Maple Mono NF, installed for the user and made the default monospace font.
 *
 * The .ttf files are checked in rather than fetched: this build is a browser
 * patch of upstream Maple Mono, recorded by config.json and
 * patch-in-browser.json alongside them, and no release URL reproduces it.
 * Those two files are excluded from the symlink so only fonts and the licence
 * reach the font directory.
 *
 * Two settings, not one, because there are two independent lookups and neither
 * feeds the other: GNOME's monospace-font-name, read only by applications that
 * ask for it by name, and fontconfig's generic `monospace` family, which is
 * what everything else resolves. Each file says which applications it covers.
 */
function fonts(): Mise {
  return {
    dotfiles: {
      "~/.local/share/fonts/MapleMono-NF": {
        source: "fonts/MapleMono-NF",
        mode: "symlink-each",
        exclude: ["*.json"],
      },
      "~/.config/fontconfig/conf.d/99-maple-mono.conf":
        "fonts/fontconfig-monospace.conf",
    },
    bootstrap: {
      // mise will not create a managed file's parent directory.
      directories: {
        "/etc/dconf/db/local.d": { mode: "0755", owner: "root", group: "root" },
      },
      files: {
        "/etc/dconf/db/local.d/10-monospace-font": {
          source: "fonts/dconf-monospace-font",
          mode: "0644",
          owner: "root",
          group: "root",
        },
      },
      hooks: {
        // Both are derived state that mise has no declarative form for, and
        // both need their inputs on disk first: the font cache is built from
        // the dotfiles phase's symlinks, and the dconf binary database is
        // compiled from the file above. fontconfig needs no such step — it
        // re-reads its configuration on every application start.
        final: {
          run: [
            "fc-cache --force ~/.local/share/fonts",
            "sudo dconf update",
          ],
        },
      },
    },
  };
}

// [An LLM generated the comments in the terminal() function below.]
/**
 * Catppuccin in Ptyxis, the default terminal.
 *
 * Helix is not here: its theme is one line in tools/helix/config.toml, because
 * catppuccin_latte ships in the Helix runtime and needs no file of its own.
 * Ptyxis needs both files below, because Ptyxis bundles no dynamic Catppuccin
 * palette and because the palette and the choice of palette are read by
 * different things: Ptyxis enumerates ~/.local/share/org.gnome.Ptyxis/palettes
 * for palettes it could use, and gsettings decides which one it does use.
 *
 * Both are defaults rather than policy. Nothing here is locked, so the Ptyxis
 * preferences dialogue can still choose something else; the per-user value it
 * writes outranks the dconf file.
 */
function terminal(): Mise {
  return {
    dotfiles: {
      "~/.local/share/org.gnome.Ptyxis/palettes/catppuccin-dynamic.palette":
        "terminal/catppuccin-dynamic.palette",
    },
    bootstrap: {
      // mise will not create a managed file's parent directory.
      directories: {
        "/etc/dconf/db/local.d": { mode: "0755", owner: "root", group: "root" },
      },
      files: {
        "/etc/dconf/db/local.d/20-ptyxis-palette": {
          source: "terminal/dconf-ptyxis-palette",
          mode: "0644",
          owner: "root",
          group: "root",
        },
      },
      hooks: {
        // The binary database is compiled from the files above, so this
        // cannot run before them. fonts() asks for the same rebuild and
        // dedupeHooks collapses the pair, which is what lets this function
        // state its own requirement rather than rely on fonts() being present.
        final: { run: ["sudo dconf update"] },
      },
    },
  };
}

/**
 * Backups to a Hetzner storage box.
 *
 * Pure: everything here is a description of the desired state. The key is
 * generated on the target by the post-dotfiles hook (a key is machine-specific
 * and must never travel), and the repository password is prompted for once by
 * the pre-packages hook and cached by tools/secret.
 */
function backup(config: Config): Mise {
  if (!config.features?.backup) return {};

  const { host, user } = config.features.backup;

  return {
    vars: { backup_host: host, backup_user: user, backup_port: BACKUP_PORT },
    dotfiles: {
      "~/.local/bin/restic-backup": "backups/restic-backup.sh",
      "~/.config/restic/exclude": "backups/exclude",
      "~/.ssh/config.d/10-storagebox.conf": {
        source: "ssh/storagebox.conf.tmpl",
        mode: "template",
      },
    },
    bootstrap: {
      // mise will not create a managed file's parent directory.
      directories: { "~/.config/restic": { mode: "0700" } },
      files: {
        // Not a dotfile entry: `mode = "template"` copies the *source* file's
        // permissions, and git records only the exec bit, so a checked-in
        // template would render this password world-readable. A managed file
        // takes an explicit mode.
        "~/.config/restic/env": {
          source: "backups/restic-env.tmpl",
          template: true,
          mode: "0600",
        },
      },
      hooks: {
        // The env file renders during the files phase, which runs well before
        // the dotfiles phase — pre-packages is the only hook early enough to
        // have the password cached in time.
        "pre-packages": { run: ["tools/secret ensure restic_password"] },
        // Needs ~/.ssh/config.d/10-storagebox.conf, which arrives with the
        // dotfiles, so that the enrolment goes through the `storagebox` alias.
        "post-dotfiles": { run: ["backups/enrol-backup.sh --ensure"] },
      },
      linux: {
        systemd: {
          units: {
            "restic-backup": {
              description:
                `restic backup of ${config.vars.hostname} to offsite repository`,
              type: "oneshot",
              exec_start: "%h/.local/bin/restic-backup",
              after: ["network-online.target"],
              wants: ["network-online.target"],
              wanted_by: [],
              start: false,
            },
            "restic-backup-timer": {
              description: `regular restic backup timer`,
              unit: "restic-backup",
              on_calendar: "0/2:00",
              persistent: true, // for laptops/devices that may not always be running
            },
          },
        },
      },
    },
  };
}

/**
 * Sunshine remote desktop host, reachable only over Tailscale.
 *
 * The machine-specific values come from setup.toml and are handed to the target
 * as `~/.config/sunshine/host.env`, whose existence is also how
 * setup-sunshine.sh knows the feature is enabled here. Nothing in this function
 * runs unless the feature is configured, which is what keeps every other
 * machine unaffected.
 *
 * The root-owned files are `bootstrap.files` rather than dotfiles: dotfiles
 * write as the invoking user with no elevation, so an /etc target fails with a
 * plain permission error unless the whole run is root. bootstrap.files retries
 * as root on the first permission error, and it takes the explicit owner/mode
 * these need anyway — dotfiles copy permissions from the source file and have
 * no owner/group field. The tradeoff is that bootstrap.files will not create a
 * managed file's parent, hence the [bootstrap.directories] entries below.
 *
 * Unlike backup(), this one is not pure: `vars` is out of scope for
 * `[bootstrap.files]` templates, so the one templated file is rendered here.
 */
async function remoteDesktopServer(config: Config): Promise<Mise> {
  const feature = config.features?.["remote-desktop-server"];
  if (!feature) return {};

  const { user, connector, mode } = feature;

  // `[bootstrap.files]` templates render with only config_root/cwd/env/secret()
  // in scope — no `vars` — so this one is rendered at generation time and
  // emitted as `content`, the same way hostname() handles /etc/hostname.
  const gdmCustomConf = (await Deno.readTextFile(
    "./remote-desktop/gdm-custom.conf.tmpl",
  )).replaceAll("{{ vars.remote_desktop_user }}", user);

  return {
    vars: {
      remote_desktop_user: user,
      remote_desktop_connector: connector,
      remote_desktop_mode: mode,
    },
    dotfiles: {
      // User-owned, so dotfiles applies cleanly and creates ~/.config/sunshine.
      "~/.config/sunshine/sunshine.conf": {
        source: "remote-desktop/sunshine.conf.tmpl",
        mode: "template",
      },
      "~/.config/sunshine/apps.json": "remote-desktop/apps.json",
      "~/.config/sunshine/host.env": {
        source: "remote-desktop/host.env.tmpl",
        mode: "template",
      },
    },
    bootstrap: {
      packages: {
        // Not optional. The Sunshine bottle is missing a libquadmath
        // dependency, and without it every invocation dies at startup.
        "brew:gcc": "latest",
      },
      // mise will not create a managed file's parent directory.
      directories: {
        "/etc/dconf/db/local.d": { mode: "0755", owner: "root", group: "root" },
        "/etc/dconf/db/local.d/locks": {
          mode: "0755",
          owner: "root",
          group: "root",
        },
      },
      files: {
        "/etc/gdm/custom.conf": {
          content: gdmCustomConf,
          mode: "0644",
          owner: "root",
          group: "root",
        },
        "/etc/dconf/db/local.d/00-never-sleep": {
          source: "remote-desktop/dconf-never-sleep",
          mode: "0644",
          owner: "root",
          group: "root",
        },
        "/etc/dconf/db/local.d/locks/00-never-sleep": {
          source: "remote-desktop/dconf-never-sleep.locks",
          mode: "0644",
          owner: "root",
          group: "root",
        },
        "/etc/NetworkManager/conf.d/10-wifi-powersave-off.conf": {
          source: "remote-desktop/nm-wifi-powersave-off.conf",
          mode: "0644",
          owner: "root",
          group: "root",
        },
      },
      hooks: {
        // Must precede the packages phase: Homebrew 6 refuses to load a
        // third-party tap until it is trusted. `sudo -v` here is what makes the
        // whole run ask for a password once, up front, rather than at whatever
        // moment the final hook happens to reach its first sudo.
        "pre-packages": {
          run: [
            "sudo -v",
            "tools/secret ensure sunshine_password",
            "brew tap LizardByte/homebrew",
            "brew trust lizardbyte/homebrew",
            // Homebrew is the only route that can do KMS capture: cap_sys_admin
            // cannot be granted inside a Flatpak sandbox. It cannot be a
            // [bootstrap.packages] entry, though: mise's brew backend reads
            // formula metadata from the tap's own api/formula/*.json and
            // refuses to proxy to the brew CLI, and LizardByte publishes none,
            // so the declarative route 404s. Re-running is safe — brew warns
            // and exits 0 when the formula is already installed.
            "brew install lizardbyte/homebrew/sunshine",
          ],
        },
        // Last: it needs the packages installed, the managed files written and
        // the user unit defined before it can converge and verify.
        final: { run: ["remote-desktop/setup-sunshine.sh --ensure"] },
      },
      linux: {
        systemd: {
          units: {
            sunshine: {
              description: "Sunshine remote desktop host",
              exec_start: "/home/linuxbrew/.linuxbrew/bin/sunshine",
              // graphical-session.target is the whole trick behind starting at
              // boot with nobody logged in: GDM autologin creates that session,
              // and the unit rides it. Capture needs the session's DRM access,
              // so it cannot be a system unit.
              after: ["graphical-session.target"],
              wanted_by: ["graphical-session.target"],
              restart: "on-failure",
            },
          },
        },
      },
    },
  };
}

/**
 * Drop repeated commands from each hook, keeping the first of each.
 *
 * deepMerge concatenates arrays, so two functions that both need the same
 * convergence step — `sudo dconf update`, for one — contribute it twice. Every
 * hook command here is idempotent, so a repeat is noise rather than a fault,
 * but each function has to keep asking for what it needs: it cannot know that
 * another function is present to ask on its behalf.
 *
 * [An LLM generated this comment.]
 */
function dedupeHooks(mise: Mise): Mise {
  for (const hook of Object.values(mise.bootstrap?.hooks ?? {})) {
    if (typeof hook === "object" && Array.isArray(hook.run)) {
      hook.run = [...new Set(hook.run)];
    }
  }
  return mise;
}

async function main() {
  const config = await loadConfig("./setup.toml");
  const file = toml.stringify(
    dedupeHooks(deepMerge(
      hostname(config),
      environment(),
      fish(),
      git(config),
      ssh(),
      tools(),
      fonts(),
      terminal(),
      backup(config),
      await remoteDesktopServer(config),
    )),
  );

  await Deno.writeTextFile("./mise.bootstrap.toml", file);
}

type Config = z.infer<typeof MachineToml>;

const MachineToml = z.object({
  vars: z.object({ hostname: z.string(), git_email: z.string().optional() }),
  features: z.object({
    backup: z.object({ host: z.string(), user: z.string() }).optional(),
    // connector and mode are config rather than constants because the kernel
    // argument they build names a specific DRM connector on a specific box.
    "remote-desktop-server": z.object({
      user: z.string(),
      connector: z.string().default("HDMI-A-1"),
      mode: z.string().default("1920x1080@60"),
    }).optional(),
  }).optional(),
}).strict();

async function loadConfig(source: string): Promise<Config> {
  const text = await Deno.readTextFile(source);
  const object = toml.parse(text);
  return MachineToml.parse(object);
}

await main();
