# Protect a production release

Start at **Academy → Azure DevOps release lab → Start release lab**. You can also start from the Azure DevOps organization home. **Continue lab** reopens your project.

The simulator creates a separate project named `Release-lab` or the next available numbered name. It contains a storefront, a user story, a Git repository with two branches, a YAML pipeline, a variable group and a production environment. You act as both developer and reviewer. There is no connection to a live Azure DevOps organization.

## Exercise

Use **Return to lab** after each setting. The progress indicator checks your configuration and run history.

| Step | Action | What to look for |
| --- | --- | --- |
| 1 | Open **Branch policies**. Enable **Check for linked work items**. | Direct commits to main are now blocked. A pull request needs a linked Boards item. |
| 2 | Open **Pipeline permissions**. Choose the production environment, turn off **Open access**, select **Website delivery** and save. | Only the selected pipeline can deploy. Leaving all boxes empty blocks every pipeline. |
| 3 | Open **Approvals and checks**. Enable **Branch control**, enter `refs/heads/main`, require branch protection and enable approval. Save checks. | The environment evaluates the source branch before requesting manual approval. |
| 4 | Select **Run feature branch**. | Build publishes the website artifact. Deploy fails because `feature/banner` is outside the allowed branches. This failure is expected. |
| 5 | Select **Run main** and approve the deployment. | Deploy downloads the artifact and verifies that the home page is present. Open **Pipelines → Environments** to see the deployment record. |

After step 5, try **Run main** again and reject the deployment. Select **Rerun failed stages** and approve it. Compare the original build and artifact with the retried deployment. The successful build is reused.

## What the settings change

- **Project settings → Repositories** controls review count, work item linking and build validation for the default branch. Choose a build-only validation pipeline. New source commits need fresh validation.
- **Pipelines → Settings** controls implicit CI and manual inputs at project level. Disabling implied CI leaves explicit triggers in place. The parameters-only option is a simplified lab rule that blocks custom queue-time variables.
- **Pipeline permissions** applies to environments, variable groups and service connections. Existing resources without an access list retain open access. New connections created through the form start restricted. The simulated Azure identity still needs the correct scope and role.
- **Approvals and checks** accepts exact, fully qualified Git branch names. The simulator treats the default branch as protected when at least one policy is active. Branch protection, allowed branches and pipeline access are checked again after approval.

## Saving and troubleshooting

Wait for **Saved + copied** when using the Windows launcher, or **Saved locally** on the standalone Node server. Select the status to open storage settings. The Windows mirror is at `%USERPROFILE%\AzureLabData\current\nube.json`. DevOps projects and runs live under `devops.projects`. The exercise checks the current settings and recent runs. It awards no Academy XP.

If the run remains at **Waiting for approval**, open the pending run from **Learning lab → Recent runs**. If it fails before Build, check permissions for the web-config variable group. If Deploy is blocked, check the production environment permissions and the allowed branch. Use only fictional training data, including any secrets.

## Compare with Azure DevOps

- [Branch policies in Azure Repos](https://learn.microsoft.com/en-us/azure/devops/repos/git/branch-policies?view=azure-devops)
- [Approvals and checks in Azure Pipelines](https://learn.microsoft.com/en-us/azure/devops/pipelines/process/approvals?view=azure-devops)
- [Resource and pipeline permissions](https://learn.microsoft.com/en-us/azure/devops/pipelines/policies/permissions?view=azure-devops)
