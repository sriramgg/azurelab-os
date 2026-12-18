# Troubleshooting and recovery

## Docker Desktop cannot connect

A message mentioning `dockerDesktopLinuxEngine` and a missing named pipe means the Docker client cannot reach the selected Linux engine. The Windows launcher checks connectivity before it starts an install.

Open PowerShell and run the commands one at a time.

```powershell
docker desktop start
docker desktop status
docker info --format "{{.OSType}}"
docker context ls
```

Wait for `linux` from the third command. If Docker Desktop is using Windows containers, switch to Linux containers. If the Desktop CLI command is unavailable, open Docker Desktop from the Start menu. For a WSL backend startup error, review Docker Desktop's message and check `wsl --status` and `wsl -l -v`.

Run **INSTALL_AND_START.bat** if the installation did not finish. Otherwise use **START_LAB.bat**. Keep the Docker volume and browser profile intact.

## Missing resources

1. If a tab still shows the missing work, export it from **Settings → Data** before closing or refreshing. Do this before changing the installation.
2. Check the original browser profile and address. The Docker launcher uses [localhost:8090](http://localhost:8090). Running Node directly uses a different data directory.
3. In **All resources**, clear filters and check both subscriptions.
4. In PowerShell, run `docker volume inspect azlab-data` and `docker inspect azure-lab --format "{{json .Mounts}}"`. The container's `/data` mount should point to `azlab-data`. If it is missing, check the selected Docker context. Creating an empty volume cannot recover previous work.
5. Run **CHECK_STORAGE.bat** from the Windows installation folder. It checks the primary saves, the Windows copy and the inventory revision. Keep the tab open if the save is pending.
6. Check `%USERPROFILE%\AzureLabData\current` and `%USERPROFILE%\AzureLabData\backups`. Copy any recovery files to a separate location before importing.

The launcher refuses to replace an unexpected volume. Do not factory-reset Docker, remove volumes or clear browser storage to troubleshoot a missing save.

## Restore a backup

First export the current state. Under **Settings → Data → Import**, select a lab export, `nube.json` or `academia.json` and confirm only after checking the file. Import replaces the corresponding state. The inventory is a summary and cannot restore the cloud. Save, refresh, then verify the expected resource names.

## VM creation fails with a managed identity

In the VM wizard, open **Management** and enable the system-assigned identity. Enter `project=web` under **Tags**. The command preview should contain `--assign-identity '[system]'`. After a successful deployment, compare **Identity → Object (principal) ID** with the output of `az vm identity show` in simulated Cloud Shell.

If the old error remains, verify the latest notification and check whether the VM already exists before retrying. Save any work, run the installer from this checkout and refresh with Ctrl+F5. Older notifications can remain in the saved history.

## Server unavailable or port in use

Use `docker compose ps` and `docker logs --tail 60 azure-lab` from the repository folder. Check [the health endpoint](http://localhost:8090/api/health) for a JSON response with status `ok`. Keep logs and exports private. A working health check confirms the server is reachable. Use **CHECK_STORAGE.bat** to verify saved data.
