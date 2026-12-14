import React, { useState, Fragment, useEffect, useImperativeHandle, useRef } from "react"
import PropTypes from "prop-types";
import {
  Button,
  Avatar,
  Card,
  InputGroup,
  Separator,
  Chip,
  Tabs,
  TextField,
  Tooltip,
} from "@heroui/react";
import { LuArrowLeft, LuGitMerge, LuInfo, LuLayers, LuPlus, LuSearch, LuX } from "react-icons/lu";
import { useDispatch, useSelector } from "react-redux";
import { useNavigate, useParams } from "react-router";
import { cloneDeep, findIndex } from "lodash";
import moment from "moment";
import toast from "react-hot-toast";

import { getTeamConnections, selectConnections } from "../../slices/connection";
import {
  updateDataset, createDataRequest, updateDataRequest, deleteDataRequest, runDataRequest,
  selectDataRequests,
  getDataRequestsByDataset,
} from "../../slices/dataset";
import getConnectionLogo from "../../modules/getConnectionLogo";
import DatarequestSettings from "./DatarequestSettings";
import Container from "../../components/Container";
import { useTheme } from "../../modules/ThemeContext";
import { selectProjects } from "../../slices/project";
import { selectTeam } from "../../slices/team";
import canAccess from "../../config/canAccess";
import { selectUser } from "../../slices/user";
import { findSourceForConnection, isSourceAiPowered } from "../../sources";
import ChartbrewAiIcon from "../../components/ChartbrewAiIcon";

function DatasetQuery(props) {
  const { onUpdateDataset, ref } = props;

  const [selectedRequest, setSelectedRequest] = useState({});
  const [createMode, setCreateMode] = useState(false);
  const [dataRequests, setDataRequests] = useState([]);
  const [connectionSearch, setConnectionSearch] = useState("");
  const [selectedTab, setSelectedTab] = useState("queryBuilder");
  const connectionListInitRef = useRef(false);
  const pendingConfigurations = useRef(new Map());
  const saveQueue = useRef(Promise.resolve());

  const { isDark } = useTheme();
  const theme = isDark ? "dark" : "light";
  const dispatch = useDispatch();
  const params = useParams();
  const navigate = useNavigate();
  const initRef = useRef(null);

  const stateDataRequests = useSelector((state) => selectDataRequests(state, parseInt(params.datasetId, 10))) || [];
  const connections = useSelector(selectConnections);
  const dataset = useSelector((state) => state.dataset.data.find((d) => `${d.id}` === `${params.datasetId}`));
  const projects = useSelector(selectProjects);
  const team = useSelector(selectTeam);
  const user = useSelector(selectUser);

  function saveConfigurations(ids = [...pendingConfigurations.current.keys()]) {
    const save = saveQueue.current.then(async () => {
      for (const id of ids) {
        if (!pendingConfigurations.current.has(id)) continue;
        const configuration = pendingConfigurations.current.get(id);
        await dispatch(updateDataRequest({
          team_id: team.id,
          dataset_id: dataset.id,
          dataRequest_id: id,
          data: { configuration },
        })).unwrap();
        if (pendingConfigurations.current.get(id) === configuration) pendingConfigurations.current.delete(id);
      }
    });
    saveQueue.current = save.catch(() => {});
    return save;
  }

  useImperativeHandle(ref, () => ({ saveConfigurations }));

  async function testConfiguration(id) {
    await saveConfigurations([id]);
    const { response, status } = await dispatch(runDataRequest({
      team_id: team.id,
      dataset_id: dataset.id,
      dataRequest_id: id,
      getCache: false,
    })).unwrap();
    if (status.statusCode !== 200) throw new Error("Could not run the data request.");
    return response.dataRequest.responseData;
  }

  useEffect(() => {
    if (dataset?.id && team?.id && !initRef.current) {
      initRef.current = true;

      dispatch(getDataRequestsByDataset({
        team_id: team?.id,
        dataset_id: params.datasetId,
      }))
        .then((drs) => {
          if (drs.payload?.length > 1) {
            setDataRequests(drs.payload);
            setSelectedRequest(drs.payload[0] || {});
          } else if (drs.payload?.length === 1) {
            setDataRequests(drs.payload);
            setSelectedRequest(drs.payload[0] || {});
            setCreateMode(false);
          }

          if (drs.payload?.[0] > 0 && !dataset.main_dr_id) {
            dispatch(updateDataset({
              team_id: team?.id,
              dataset_id: dataset.id,
              data: { main_dr_id: drs.payload[0].id },
            }));
          }

          if (!drs.payload?.[0]) {
            setCreateMode(true);

            const urlParams = new URLSearchParams(window.location.search);
            const connectionId = urlParams.get("connection_id");
            if (connectionId) {
              _onCreateNewRequest(connections.find((c) => c.id === parseInt(connectionId, 10)));
            }
          }
        })
        .catch((err) => {
          if (err && err.message === "404") {
            setCreateMode(true);
            return true;
          }

          toast.error("Could not load data requests. Please try again or get in touch with us.");
          return err;
        });
    }
  }, [dataset, team]);

  useEffect(() => {
    if (stateDataRequests.length > 0) {
      setDataRequests((prev) => {
        if (prev.length !== stateDataRequests.length || prev.some((p, i) => p?.id !== stateDataRequests[i]?.id)) {
          return stateDataRequests;
        }
        return prev;
      });
    }
  }, [stateDataRequests]);

  useEffect(() => {
    if (!createMode || !team?.id || connectionListInitRef.current) return;

    connectionListInitRef.current = true;
    dispatch(getTeamConnections({ team_id: team.id }));
  }, [createMode, dispatch, team?.id]);

  const _updateDataRequest = (newData) => {
    let newDr = newData;
    // transform the headers array
    if (newDr && newDr.formattedHeaders && newDr.formattedHeaders.length > 0) {
      const { formattedHeaders } = newDr;
      let newHeaders = {};
      for (let i = 0; i < formattedHeaders.length; i++) {
        if (formattedHeaders[i].key && formattedHeaders[i].value) {
          newHeaders = { [formattedHeaders[i].key]: formattedHeaders[i].value, ...newHeaders };
        }
      }

      newDr = { ...newDr, headers: newHeaders };
    }

    // update the item in the array
    const drIndex = findIndex(dataRequests, { id: newDr.id });
    if (drIndex > -1) {
      const newDrArray = cloneDeep(dataRequests);
      newDrArray[drIndex] = newDr;
      setDataRequests(newDrArray);
    }
  };

  const _onSaveRequest = (dr = selectedRequest) => {
    return dispatch(updateDataRequest({
      team_id: team?.id,
      dataset_id: dataset.id,
      dataRequest_id: dr.id,
      data: dr,
    }))
      .then((data) => {
        if (data.error) throw new Error(data.error.message);
        const savedDr = data.payload;
        setSelectedRequest(savedDr);

        // if it's the first data request, update the main_dr_id
        if (dataRequests.length === 1 && !dataset.main_dr_id) {
          dispatch(updateDataset({
            team_id: team?.id,
            dataset_id: dataset.id,
            data: { main_dr_id: savedDr.id }
          }));
          toast.success("Dataset updated");
        }

        // update the dataRequests array and replace the item
        _updateDataRequest(savedDr);
      })
      .catch((e) => {
        return e;
      });
  };

  const _onCreateNewRequest = (connection) => {
    return dispatch(createDataRequest({
      team_id: team?.id,
      dataset_id: dataset.id,
      data: {
        dataset_id: dataset.id,
        connection_id: connection.id,
      }
    }))
      .then((newDr) => {
        if (dataRequests.length < 1) {
          dispatch(updateDataset({
            team_id: team?.id,
            dataset_id: dataset.id,
            data: { main_dr_id: newDr.payload.id },
          }));
          toast.success("Dataset updated");
        }

        setSelectedRequest(newDr.payload);
        setCreateMode(false);

        // update the dataRequests array
        const newDrArray = cloneDeep(dataRequests);
        newDrArray.push(newDr.payload);
        setDataRequests(newDrArray);
      })
      .catch((e) => {
        toast.error("Could not create connection. Please try again or get in touch with us.");
        return e;
      });
  };

  const _onSelectDataRequest = (dr) => {
    setSelectedRequest(dr);
    setCreateMode(false);
  };

  const _onDeleteRequest = (drId) => {
    if (selectedRequest) {
      dispatch(deleteDataRequest({
        team_id: team?.id,
        dataset_id: dataset.id,
        dataRequest_id: drId
      }))
        .then(() => {
          // update the dataRequests array
          pendingConfigurations.current.delete(drId);
          const newDrArray = cloneDeep(dataRequests);
          const newDrs = newDrArray.filter((dr) => dr.id !== drId)
          setDataRequests(newDrs);
          if (newDrs.length === 0) {
            setCreateMode(true);
          } else {
            setSelectedRequest(newDrs[0]);
          }
        })
        .catch((e) => {
          return e;
        });
    }
  };

  const _filteredConnections = () => {
    if (connectionSearch.length > 0) {
      return connections.filter((c) => c?.name?.toLowerCase().includes(connectionSearch.toLowerCase()));
    }

    return connections;
  };

  const _getConnectionTags = (projectIds) => {
    const tags = [];
    if (!projects || !projectIds) return tags;
    projectIds.forEach((projectId) => {
      const project = projects.find((p) => p.id === projectId);
      if (project) {
        tags.push(project.name);
      }
    });

    return tags;
  };

  const _getJoinSettingsJoinCount = () => dataset?.joinSettings?.joins?.length || 0;

  const _hasJoinConfiguration = () => {
    const joins = dataset?.joinSettings?.joins;
    if (!joins?.length) return false;
    return joins.some(
      (j) => j.join_id != null && String(j.dr_field || "").trim() !== "" && String(j.join_field || "").trim() !== ""
    );
  };

  const _isMainDataRequest = (dr) => {
    if (dataset?.main_dr_id == null || !dr?.id) return false;
    return `${dataset.main_dr_id}` === `${dr.id}`;
  };

  const _isDataRequestInJoin = (dr) => {
    const joins = dataset?.joinSettings?.joins;
    if (!joins?.length || dr?.id == null) return false;
    return joins.some(
      (j) =>
        (j.dr_id != null && `${j.dr_id}` === `${dr.id}`) ||
        (j.join_id != null && `${j.join_id}` === `${dr.id}`)
    );
  };

  const _renderDataRequestTabChip = (dr) => {
    if (_isMainDataRequest(dr)) {
      return (
        <Chip size="sm" variant="primary">
          main
        </Chip>
      );
    }
    if (_isDataRequestInJoin(dr)) {
      return (
        <Chip size="sm" variant="primary" color="success">
          joined
        </Chip>
      );
    }
    return (
      <Chip size="sm" variant="primary" color="warning">
        needs config
      </Chip>
    );
  };

  const _canAccess = (role) => {
    return canAccess(role, user.id, team.TeamRoles);
  };

  const _renderDataRequestBuilder = (dr) => {
    if (`${selectedRequest?.id}` !== `${dr.id}` || !selectedRequest.Connection) {
      return null;
    }

    const source = findSourceForConnection(selectedRequest.Connection);
    const DataRequestBuilder = source?.frontend?.DataRequestBuilder;

    if (!DataRequestBuilder) {
      return null;
    }

    return (
      <DataRequestBuilder
        dataRequest={dr}
        connection={dr.Connection}
        onChangeRequest={_updateDataRequest}
        onConfigurationChange={(configuration) => {
          pendingConfigurations.current.set(dr.id, configuration);
          _updateDataRequest({ ...dr, configuration });
        }}
        onTestConfiguration={() => testConfiguration(dr.id)}
        onSave={_onSaveRequest}
        onDelete={() => _onDeleteRequest(dr.id)}
      />
    );
  };

  return (
    <>
      <div className="flex h-full flex-col gap-3 overflow-y-auto py-3">
        <div className="flex flex-row items-center">
          <Tabs
            variant="primary"
            selectedKey={selectedTab}
            onSelectionChange={(key) => {
              setSelectedTab(key);
              setCreateMode(false);
            }}
            className="max-w-full"
          >
            <Tabs.ListContainer className="w-fit max-w-full rounded-full border border-divider bg-background">
              <Tabs.List className="w-fit min-w-0 gap-1">
                <Tabs.Tab
                  className="group h-10 w-fit shrink-0 px-5 font-semibold data-[selected=true]:text-foreground"
                  id="queryBuilder"
                >
                  <Tabs.Indicator />
                  <div className="flex flex-row items-center gap-2">
                    <LuLayers className="text-muted group-data-[selected=true]:text-accent" size={16} />
                    <span>Query builder</span>
                  </div>
                </Tabs.Tab>
                <Tabs.Tab
                  className="group h-10 w-fit shrink-0 px-5 font-semibold data-[selected=true]:text-foreground"
                  id="joinSettings"
                >
                  <Tabs.Indicator />
                  <div className="flex flex-row items-center gap-2">
                    <LuGitMerge className="text-muted group-data-[selected=true]:text-accent" size={16} />
                    <span>Join settings</span>
                    {_hasJoinConfiguration() && (
                      <Chip size="sm" variant="soft" className="rounded-sm">
                        {`${_getJoinSettingsJoinCount()} join${_getJoinSettingsJoinCount() === 1 ? "" : "s"}`}
                      </Chip>
                    )}
                  </div>
                </Tabs.Tab>
              </Tabs.List>
            </Tabs.ListContainer>
          </Tabs>
        </div>
      </div>
      <div className="grid grid-cols-12">
        {!createMode && selectedTab === "joinSettings" && (
          <div className="col-span-12">
            <DatarequestSettings
              dataset={dataset}
              dataRequests={dataRequests}
              onChange={onUpdateDataset}
            />
          </div>
        )}
        {!createMode && selectedTab === "queryBuilder" && (
          <div className="col-span-12 overflow-hidden rounded-3xl border border-divider bg-surface">
            {dataRequests && dataRequests.length > 0 && (
              <div className="border-b border-divider bg-surface-secondary px-5 pt-3">
                <div className="flex w-full flex-row items-end gap-3">
                  <Tabs
                    className="min-w-0 flex-1"
                    onSelectionChange={(key) => {
                      const nextRequest = dataRequests.find((dr) => `${dr.id}` === `${key}`);
                      if (nextRequest) _onSelectDataRequest(nextRequest);
                    }}
                    selectedKey={`${selectedRequest?.id || dataRequests[0]?.id}`}
                    variant="secondary"
                  >
                    <Tabs.ListContainer className="max-w-full border-b-0 bg-transparent">
                      <Tabs.List aria-label="Data requests" className="w-fit min-w-0 p-0">
                        {dataRequests.map((dr) => (
                          <Tabs.Tab
                            className="h-11 w-fit shrink-0 px-2 font-semibold"
                            id={`${dr.id}`}
                            key={dr.id}
                          >
                            <Tabs.Indicator />
                            <div className="flex min-w-0 flex-row items-center gap-2">
                              <div className="h-6 w-6 shrink-0">
                                <img
                                  src={getConnectionLogo(dr?.Connection, theme === "dark")}
                                  alt={`${dr?.Connection?.subType || dr?.Connection?.type} logo`}
                                  className="h-full w-full rounded-sm border border-divider object-contain p-0.5"
                                />
                              </div>
                              <span className="max-w-md truncate">{dr?.Connection?.name}</span>
                              {_renderDataRequestTabChip(dr)}
                            </div>
                          </Tabs.Tab>
                        ))}
                      </Tabs.List>
                    </Tabs.ListContainer>
                  </Tabs>
                  {_canAccess("teamAdmin") && (
                    <Button
                      size="sm"
                      variant="ghost"
                      onPress={() => setCreateMode(true)}
                      className="mb-2 shrink-0 font-semibold text-muted hover:text-foreground"
                    >
                      <div className="flex flex-row items-center gap-2">
                        <LuPlus size={16} />
                        <span>Add data request</span>
                      </div>
                    </Button>
                  )}
                  {_canAccess("teamAdmin") && (
                    <Tooltip
                      delay={0}
                    >
                      <Tooltip.Trigger>
                        <Button
                          aria-label="About data requests"
                          size="sm"
                          variant="ghost"
                          isIconOnly
                          className="mb-2 ml-auto shrink-0 text-muted"
                        >
                          <LuInfo size={16} />
                        </Button>
                      </Tooltip.Trigger>
                      <Tooltip.Content placement="bottom">
                        Add another data request, then use Join settings to combine the results.
                      </Tooltip.Content>
                    </Tooltip>
                  )}
                </div>
              </div>
            )}
            <div className="">
              {dataRequests.map((dr) => (
                <Fragment key={dr.id}>
                  {_renderDataRequestBuilder(dr)}

                  {!selectedRequest?.Connection && selectedRequest?.id === dr.id && (
                    <div className="p-4">
                      <p className="font-semibold">This data request does not have a connection.</p>
                      <p className="text-sm text-default-500">{"Delete this request, then add a new data request."}</p>
                      <div className="h-4" />
                      <Button
                        onPress={() => _onDeleteRequest(selectedRequest.id)}
                        color="danger"
                        size="sm"
                      >
                        Delete
                      </Button>
                    </div>
                  )}
                </Fragment>
              ))}
            </div>
          </div>
        )}
        {createMode && (
          <div className="col-span-12 md:col-span-12 w-full max-w-(--breakpoint-2xl) mx-auto pb-20 bg-surface rounded-3xl border border-divider p-4">
            <div className="h-2" />
            <div className="flex flex-row items-center gap-2">
              {stateDataRequests.length > 0 && (
                <Button variant="tertiary" isIconOnly onPress={() => setCreateMode(false)} size="sm">
                  <LuArrowLeft size={16} />
                </Button>
              )}
              <div className="text-lg font-tight font-semibold">Select a connection</div>
            </div>
            <div className="h-4" />
            {connections.length > 0 && (
              <div>
                <TextField aria-label="Search connections" className="max-w-[300px]" name="connection-search">
                  <InputGroup fullWidth variant="secondary">
                    <InputGroup.Prefix className="border-0">
                      <LuSearch size={16} className="text-muted" aria-hidden />
                    </InputGroup.Prefix>
                    <InputGroup.Input
                      placeholder="Search connections"
                      onChange={(e) => setConnectionSearch(e.target.value)}
                      value={connectionSearch}
                    />
                    {connectionSearch ? (
                      <InputGroup.Suffix className="pr-2">
                        <Button
                          isIconOnly
                          aria-label="Clear search"
                          size="sm"
                          variant="ghost"
                          onPress={() => setConnectionSearch("")}
                        >
                          <LuX size={16} />
                        </Button>
                      </InputGroup.Suffix>
                    ) : null}
                  </InputGroup>
                </TextField>
              </div>
            )}
            <div className="h-4" />
            <div className="grid grid-cols-12 gap-4">
              {_filteredConnections().length === 0 && connections.length === 0 && (
                <div className="col-span-12 flex flex-col">
                  <p className="text-default-500">{"No connections found. Please create a connection first."}</p>
                  <div className="h-4" />
                  <div>
                    <Button
                      onPress={() => navigate("/connections/new")}
                      color="primary"
                    >
                      Create a connection
                    </Button>
                  </div>
                </div>
              )}

              {_filteredConnections().length === 0 && connections.length > 0 && (
                <div className="col-span-12 flex flex-col">
                  <p className="text-default-500">{"No connections found with this search query. Please try again."}</p>
                  <div className="h-4" />
                  <div>
                    <Button
                      onPress={() => setConnectionSearch("")}
                      variant="tertiary"
                    >
                      Clear search
                      <LuX />
                    </Button>
                  </div>
                </div>
              )}

              {_filteredConnections().map((c) => {
                return (
                  <div className="col-span-12 sm:col-span-6 md:sm:col-span-4" key={c.id}>
                    <Card
                      role="button"
                      tabIndex={0}
                      onClick={() => _onCreateNewRequest(c)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") {
                          e.preventDefault();
                          _onCreateNewRequest(c);
                        }
                      }}
                      className="h-full w-full cursor-pointer border border-content3 shadow-none transition-colors hover:bg-surface-secondary/40"
                    >
                      <Card.Content className="p-4 pl-unit-8">
                        <div className="flex flex-row items-center justify-between">
                          <div className="flex flex-col gap-1">
                            <div className="text-lg font-semibold">{c.name}</div>
                            {isSourceAiPowered(findSourceForConnection(c)) && (
                              <Chip variant="soft" color="accent" size="sm" className="max-w-fit">
                                <ChartbrewAiIcon size={14} />
                                <Chip.Label>{"AI-powered"}</Chip.Label>
                              </Chip>
                            )}
                          </div>
                          <Avatar className="rounded-sm">
                            <Avatar.Image className="object-contain p-[15%]" src={getConnectionLogo(c, theme === "dark")} alt={`${c.type} logo`} />
                            <Avatar.Fallback />
                          </Avatar>
                        </div>
                        <div className="h-4" />
                        <div className="flex flex-row items-center">
                          <span className="text-xs text-default-400">
                            {`Created on ${moment(c.createdAt).format("LLL")}`}
                          </span>
                        </div>
                      </Card.Content>
                      <Separator />
                      {_getConnectionTags(c.project_ids).length > 0 && (
                        <>
                          <Card.Content>
                            <div className="flex flex-row items-center gap-1 flex-wrap">
                              {_getConnectionTags(c.project_ids).map((tag) => (
                                <Chip key={tag} variant="primary" size="sm">
                                  {tag}
                                </Chip>
                              ))}
                            </div>
                          </Card.Content>
                          <Separator />
                        </>
                      )}
                      <Card.Footer>
                        <Container>
                          <div className="flex flex-row justify-center">
                            <Button
                              variant="tertiary"
                              onPress={() => _onCreateNewRequest(c)}
                              size="sm"
                              fullWidth
                            >
                              Select
                            </Button>
                          </div>
                        </Container>
                      </Card.Footer>
                    </Card>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </>
  )
}

DatasetQuery.propTypes = {
  ref: PropTypes.object,
  onUpdateDataset: PropTypes.func.isRequired,
};

export default DatasetQuery
