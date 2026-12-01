import React, { useEffect, useState } from "react";
import PropTypes from "prop-types";
import { motion, useReducedMotion } from "framer-motion";
import { useDispatch, useSelector } from "react-redux";
import {
  Accordion, Button, Checkbox, Chip, Description, InputGroup, Label, Radio, RadioGroup, TextField, Tooltip,
} from "@heroui/react";
import _ from "lodash";
import { LuCheck, LuCheckCheck, LuCopy, LuInfo, LuX } from "react-icons/lu";

import { ButtonSpinner } from "./ButtonSpinner";
import { generateInviteUrl } from "../slices/team";
import { selectTeam } from "../slices/team";
import { selectProjects } from "../slices/project";

/*
  Contains the team members invitation functionality
*/
function InviteMembersForm(props) {
  const [error, setError] = useState("");
  const [email, setEmail] = useState("");
  const [sent, setSent] = useState(false);
  const [loading, setLoading] = useState(false);
  const [projectAccess, setProjectAccess] = useState([]);
  const [exportAllowed, setExportAllowed] = useState(false);
  const [role, setRole] = useState("teamEditor");
  const [inviteUrl, setInviteUrl] = useState("");
  const [urlCopied, setUrlCopied] = useState(false);
  const [linkRevision, setLinkRevision] = useState(0);
  const reduceMotion = useReducedMotion();

  const { selectedProjects = null, showHeading = true, teamOnly = false } = props;

  const isTeamRole = ["teamOwner", "teamAdmin", "teamEditor", "teamViewer"].includes(role);

  const team = useSelector(selectTeam);
  const projects = useSelector(selectProjects);
  const dispatch = useDispatch();

  useEffect(() => {
    if (selectedProjects?.length > 0) {
      setProjectAccess(selectedProjects);
    }
  }, [selectedProjects]);

  useEffect(() => {
    if (inviteUrl) {
      setInviteUrl("");
    }
  }, [projectAccess, exportAllowed, role]);

  const _onGenerateUrl = async () => {
    setLoading(true);
    setError("");
    const action = await dispatch(generateInviteUrl({
      team_id: team.id,
      email,
      projects: isTeamRole ? [] : projectAccess,
      canExport: isTeamRole || exportAllowed,
      role,
    }));
    setLoading(false);
    if (action.error) {
      setError("We could not create your invite link. Try again.");
      return;
    }
    setSent(action.payload === null);
    setUrlCopied(false);
    setInviteUrl(action.payload);
    setLinkRevision((revision) => revision + 1);
  };

  const _onChangeProjectAccess = (projectId) => {
    const newAccess = [].concat(projectAccess) || [];
    const isFound = _.indexOf(projectAccess, projectId);

    if (isFound === -1) {
      newAccess.push(projectId);
    } else {
      newAccess.splice(isFound, 1);
    }

    setProjectAccess(newAccess);
  };

  const _onSelectAllProjects = () => {
    const newProjects = projects.filter((project) => !project.ghost).map((project) => project.id);

    setProjectAccess(newProjects);
  };

  const _onDeselectAllProjects = () => {
    setProjectAccess([]);
  };

  const _onCopyUrl = () => {
    setUrlCopied(true);
    navigator.clipboard.writeText(inviteUrl);
    setTimeout(() => {
      setUrlCopied(false);
    }, 2000);
  };

  const roleOptions = [
    {
      value: "teamAdmin",
      label: "Team Admin",
      description: "Access to all projects, connections, datasets, but can't delete the team or interact with the team's billing",
    },
    {
      value: "teamEditor",
      label: "Team Editor",
      description: "Can create dashboards and manage charts across the team. Cannot change connections, dataset queries, or team settings.",
    },
    {
      value: "teamViewer",
      label: "Team Viewer",
      description: "Can view and export all team dashboards and charts. Cannot make changes.",
    },
    {
      value: "projectAdmin",
      label: "Client Admin",
      description: "Can manage all charts and reports in the selected dashboards. Can also edit tagged datasets and queries.",
    },
    {
      value: "projectEditor",
      label: "Client Editor",
      description: "Can view and edit all charts and reports in the selected dashboard. Cannot view or edit any dataset queries.",
    },
    {
      value: "projectViewer",
      label: "Client Viewer",
      description: "Can view all charts and reports in the selected dashboard",
    },
  ];

  return (
    <div>
      {showHeading ? (
        <>
          <div className="text-lg font-semibold font-tight">Invite team members</div>
        </>
      ) : null}
      {!selectedProjects && (
        <>
          {showHeading && <div className="h-4" />}
          <div>
            <RadioGroup
              name="invite-role"
              aria-label="Invite role"
              variant="secondary"
              value={role}
              onChange={setRole}
            >
              {roleOptions.filter((option) => !teamOnly || option.value.startsWith("team")).map((option) => (
                <React.Fragment key={option.value}>
                  {!teamOnly && option.value === "teamAdmin" && (
                    <Chip color="accent" variant="soft" size="sm" className="self-start">
                      Team roles
                    </Chip>
                  )}
                  {option.value === "projectAdmin" && (
                    <Chip size="sm" className="mt-6 self-start border-0 bg-orange-100 text-orange-800 dark:bg-orange-500/15 dark:text-orange-300">
                      Client roles
                    </Chip>
                  )}
                  <Radio value={option.value}>
                    <Radio.Content>
                      <Radio.Control>
                        <Radio.Indicator />
                      </Radio.Control>
                      {option.label}
                    </Radio.Content>
                    <Description className="text-sm text-default-500">{option.description}</Description>
                  </Radio>
                </React.Fragment>
              ))}
            </RadioGroup>
          </div>
          <div className="h-4" />

          {!isTeamRole && (
            <div>
              <Accordion variant="surface" className="bg-surface-secondary">
                <Accordion.Item
                  id="invite-dashboard-access"
                  textValue="Select dashboard access"
                >
                  <Accordion.Heading>
                    <Accordion.Trigger>
                      <div className="flex flex-1 flex-col items-start gap-0.5 text-start">
                        <span className="font-medium">Select dashboard access</span>
                        <span className="text-sm text-default-500">
                          {projectAccess.length > 0
                            ? `${projectAccess.length} dashboard${projectAccess.length > 1 ? "s" : ""} selected`
                            : "No dashboards selected yet"}
                        </span>
                      </div>
                      <Accordion.Indicator />
                    </Accordion.Trigger>
                  </Accordion.Heading>
                  <Accordion.Panel>
                    <Accordion.Body>
                      <div className="grid grid-cols-12 gap-1 pb-4">
                        <div className="col-span-12 pb-4 flex flex-row">
                          <Button
                            size="sm"
                            variant="outline"
                            onPress={_onSelectAllProjects}
                          >
                            <LuCheckCheck />
                            Select all
                          </Button>
                          <div className="w-1" />
                          <Button
                            size="sm"
                            variant="outline"
                            onPress={_onDeselectAllProjects}
                          >
                            <LuX />
                            Deselect all
                          </Button>
                        </div>
                        {projects && projects.filter((p) => !p.ghost).map((project) => (
                          <div className="col-span-12 sm:col-span-4" key={project.id}>
                            <Checkbox
                              id={`invite-project-${project.id}`}
                              isSelected={_.indexOf(projectAccess, project.id) > -1}
                              onChange={(selected) => {
                                const wasSelected = _.indexOf(projectAccess, project.id) > -1;
                                if (selected !== wasSelected) _onChangeProjectAccess(project.id);
                              }}
                            >
                              <Checkbox.Content>
                                <Checkbox.Control className="size-4 shrink-0">
                                  <Checkbox.Indicator />
                                </Checkbox.Control>
                                {project.name}
                              </Checkbox.Content>
                            </Checkbox>
                          </div>
                        ))}
                      </div>
                    </Accordion.Body>
                  </Accordion.Panel>
                </Accordion.Item>
              </Accordion>
            </div>
          )}
        </>
      )}

      {!isTeamRole && (
        <>
          <div className="h-4" />
          <div className="flex flex-row items-center gap-1">
            <div className="font-bold">
              {"Data export permissions "}
            </div>
            <div className="w-1" />
            <Tooltip>
              <Tooltip.Trigger>
                <div><LuInfo /></div>
              </Tooltip.Trigger>
              <Tooltip.Content>
                The data export can contain sensitive information from your queries that is not necessarily visible on your charts. Only allow the data export when you intend for the users to view this data.
              </Tooltip.Content>
            </Tooltip>
          </div>
          <div className="h-1" />
          <div>
            <Checkbox
              id="invite-export-allowed"
              isSelected={exportAllowed}
              onChange={(isSelected) => setExportAllowed(isSelected)}
              variant="secondary"
            >
              <Checkbox.Content>
                <Checkbox.Control className="size-4 shrink-0">
                  <Checkbox.Indicator />
                </Checkbox.Control>
                Allow data export
              </Checkbox.Content>
            </Checkbox>
          </div>
        </>
      )}

      <div className="h-4" />
      {team.ssoEnabled && (
        <TextField name="recipient" type="email" className="mb-3">
          <Label>Recipient email</Label>
          <InputGroup variant="secondary">
            <InputGroup.Input value={email} onChange={(event) => { setEmail(event.target.value); setSent(false); }} />
          </InputGroup>
        </TextField>
      )}
      {sent && <p role="status">Invitation sent.</p>}
      <div>
        <Button
          isPending={loading}
          isDisabled={team.ssoEnabled && !email.trim()}
          onPress={_onGenerateUrl}
          variant="primary"
          size="sm"
        >
          {loading ? <ButtonSpinner /> : null}
          {team.ssoEnabled ? "Send invitation" : "Generate invite link"}
        </Button>
      </div>

      {error ? <p className="mt-3 text-sm text-danger" role="alert">{error}</p> : null}

      {inviteUrl && (
        <>
          <div className="h-4" />
          <div>
            <TextField fullWidth name="invite-url">
              <Label htmlFor="url-text">Share with one person. Generate a new link for each person.</Label>
              <motion.div
                key={linkRevision}
                initial={reduceMotion ? false : { opacity: 0.45, y: 3 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: reduceMotion ? 0 : 0.25, ease: [0.25, 1, 0.5, 1] }}
              >
                <InputGroup variant="secondary" fullWidth>
                  <InputGroup.Input id="url-text" value={inviteUrl} readOnly />
                  <InputGroup.Suffix className="pr-0">
                    <Button
                      onPress={_onCopyUrl}
                      size="sm"
                      isIconOnly
                      variant={urlCopied ? "primary" : "tertiary"}
                      aria-label="Copy invite link"
                    >
                      {urlCopied ? <LuCheck /> : <LuCopy />}
                    </Button>
                  </InputGroup.Suffix>
                </InputGroup>
              </motion.div>
            </TextField>
          </div>
          <div className="h-2" />
          <div className="flex flex-wrap items-center gap-1">
            <Chip color="warning" variant="soft" size="sm">
              {roleOptions.find((option) => option.value === role)?.label}
            </Chip>
            {!isTeamRole && (
              <>
                <div className="w-1" />
                <Chip variant="primary" size="sm">
                  {`Access to ${projectAccess.length} dashboard${projectAccess.length !== 1 ? "s" : ""}`}
                </Chip>
                <div className="w-1" />
                <Chip color="success" variant="soft" size="sm">
                  {exportAllowed ? "Data export allowed" : "Data export not allowed"}
                </Chip>
              </>
            )}
          </div>
        </>
      )}
    </div>
  );
}

InviteMembersForm.propTypes = {
  showHeading: PropTypes.bool,
  teamOnly: PropTypes.bool,
  selectedProjects: PropTypes.array,
};

export default InviteMembersForm;
