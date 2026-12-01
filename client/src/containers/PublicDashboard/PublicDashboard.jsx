import useDashboardChartData from "../ProjectDashboard/hooks/useDashboardChartData";
import { DashboardChartContent } from "../../components/DashboardChartSkeleton";
import CupLoader from "../../components/CupLoader";
import { getLayouts, getReportOrder, rowHeight } from "../../../../shared/dashboard/layout.mjs";
import React, { useState, useEffect, useCallback, useRef } from "react";
import { Link as LinkDom, useParams, useSearchParams } from "react-router";
import {
  Button, Input, Tooltip, Popover, Separator, Modal,
  Link, Chip,
  Spinner,
} from "@heroui/react";
import { useDispatch, useSelector } from "react-redux";
import { Helmet } from "react-helmet-async";
import { clone } from "lodash";
import { useDropzone } from "react-dropzone";
import toast from "react-hot-toast";
import {
  LuSquareArrowLeft,
  LuCircleCheck, LuChevronLeft, LuEye, LuImagePlus, LuPalette,
  LuRefreshCw, LuShare, LuCircleX,
  LuClipboardPen,
  LuListFilter,
} from "react-icons/lu";
import { WidthProvider, Responsive } from "react-grid-layout";
import "react-grid-layout/css/styles.css";
import "react-resizable/css/styles.css";

import AceEditor from "../../components/CodeEditor";

import {
  getPublicDashboard, getProject, updateProject, updateProjectLogo,
} from "../../slices/project";
import { selectTeams } from "../../slices/team";
import {
  runQueryOnPublic, runQueryWithFilters, selectCharts, shouldSkipFiltering, setCharts
} from "../../slices/chart";
import { blue, primary, secondary } from "../../config/colors";
import Chart from "../Chart/Chart";
import logo from "../../assets/habitadata.svg";
import { API_HOST } from "../../config/settings";
import canAccess from "../../config/canAccess";
import SharingSettings from "./components/SharingSettings";
import instructionDashboard from "../../assets/instruction-dashboard-report.png";
import Text from "../../components/Text";
import Row from "../../components/Row";
import { ButtonSpinner } from "../../components/ButtonSpinner";
import Container from "../../components/Container";
import { useTheme } from "../../modules/ThemeContext";
import TextWidget from "../Chart/TextWidget";
import { cols, margin, widthSize } from "../../modules/layoutBreakpoints";
import { selectUser } from "../../slices/user";
import DashboardFilters from "../ProjectDashboard/components/DashboardFilters";
import useInterval from "../../modules/useInterval";
import { buildChartRuntimeRequest } from "../../modules/chartRuntimeFilters";
import ColorPickerControl from "../../components/ColorPickerControl";

const ResponsiveGridLayout = WidthProvider(Responsive, { measureBeforeMount: true });

const defaultColors = [
  "#FFFFFF", "#000000", "#D9E3F0", "#F47373", "#697689", "#37D67A", primary, secondary, blue,
  "#2CCCE4", "#555555", "#dce775", "#ff8a65", "#ba68c8",
];

const PUBLIC_REPORT_CACHE_REFRESH_INTERVAL = 10 * 60 * 1000;

function PublicDashboard() {
  const [project, setProject] = useState({});
  const [loading, setLoading] = useState(true);
  const [editingTitle, setEditingTitle] = useState(false);
  const [editorVisible, setEditorVisible] = useState(false);
  const [isSaved, setIsSaved] = useState(true);
  const [saveLoading, setSaveLoading] = useState(false);
  const [newChanges, setNewChanges] = useState({
    backgroundColor: "#FFFFFF",
    titleColor: "#000000",
  });
  const [logoPreview, setLogoPreview] = useState(null);
  const [showSettings, setShowSettings] = useState(false);
  const [noCharts, setNoCharts] = useState(false);
  const [preview, setPreview] = useState(false);
  const [passwordRequired, setPasswordRequired] = useState(false);
  const [notAuthorized, setNotAuthorized] = useState(false);
  const [reportPassword, setReportPassword] = useState("");
  const [refreshLoading, setRefreshLoading] = useState(false);
  const [layouts, setLayouts] = useState(null);
  const [logoAspectRatio, setLogoAspectRatio] = useState(1);
  const [dashboardFilters, setDashboardFilters] = useState([]);
  const [chartFilters, setChartFilters] = useState({});
  const [acceptedPassword, setAcceptedPassword] = useState("");
  const [acceptedAccessKey, setAcceptedAccessKey] = useState("");
  const loadRequest = useRef(null);

  const teams = useSelector(selectTeams);
  const charts = useSelector(selectCharts);
  const user = useSelector(selectUser);

  const [searchParams] = useSearchParams();
  const { setTheme, isDark } = useTheme();
  const params = useParams();
  const dispatch = useDispatch();
  const cacheRefreshRef = useRef(false);

  const { observeChart, retryChart } = useDashboardChartData({
    projectId: project.id,
    charts,
    dashboardFilters: dashboardFilters?.[project.id] || [],
    chartFilters,
    publicAccess: {
      brewName: params.brewName,
      report: false,
      password: acceptedPassword,
      queryParams: Object.fromEntries(searchParams),
    },
    enabled: !loading && Boolean(project.id) && !passwordRequired && !notAuthorized
      && acceptedAccessKey === `${params.brewName}?${searchParams}`,
    onAccessError: (status) => {
      setProject({});
      dispatch(setCharts([]));
      setPasswordRequired(status === "403");
      setNotAuthorized(status === "401");
      if (status === "401") window.location.pathname = "/login";
    },
    loadAll: searchParams.has("accessToken"),
  });
  const filterLoading = charts.some((chart) => chart.initialDataPending && chart.initialDataRequestId && !chart.draft && chart.onReport);

  const removeStyling = searchParams.get("removeStyling") === "true";
  const removeHeader = searchParams.get("removeHeader") === "true";

  const _getReportQueryParams = () => {
    const allQueryParams = {};
    searchParams.forEach((value, key) => {
      allQueryParams[key] = value;
    });

    return allQueryParams;
  };

  const onDrop = useCallback((acceptedFiles) => {
    setNewChanges({ ...newChanges, logo: acceptedFiles });
    setIsSaved(false);

    const reader = new FileReader();
    reader.onloadend = () => {
      setLogoPreview(reader.result);
    };

    reader.readAsDataURL(acceptedFiles[0]);
  });

  const { getRootProps, getInputProps } = useDropzone({
    accept: "image/*",
    onDrop,
  });

  // Public dashboard cache refresh. This intentionally avoids source refreshes.
  useInterval(async () => {
    if (!project?.id || cacheRefreshRef.current) {
      return;
    }

    cacheRefreshRef.current = true;
    _onRefreshCharts({
      refresh: false,
      getCache: true,
      cacheOnly: true,
      showLoading: false,
    }).finally(() => {
      cacheRefreshRef.current = false;
    });
  }, PUBLIC_REPORT_CACHE_REFRESH_INTERVAL);

  useEffect(() => {
    setLoading(true);
    _fetchProject(window.localStorage.getItem("reportPassword"));

    if (searchParams.get("theme") === "light" || searchParams.get("theme") === "dark") {
      setTheme(searchParams.get("theme"));
    } else {
      setTheme("system");
    }
    return () => {
      loadRequest.current?.abort();
      loadRequest.current = null;
    };
  }, [params.brewName, searchParams.toString()]);

  useEffect(() => {
    if (project?.id) {
      setNewChanges({
        backgroundColor: project.backgroundColor || blue,
        titleColor: project.titleColor || "white",
        dashboardTitle: project.dashboardTitle || project.name,
        description: project.description,
        logo: project.logo && `${API_HOST}/${project.logo}`,
        headerCode: project.headerCode || "",
        logoLink: project.logoLink,
      });

      _checkSearchParamsForFilters();
      _checkSearchParamsForFields();

      // get and format the dashboard filters
      if (project.DashboardFilters) {
        const formattedFilters = project.DashboardFilters.filter(f => f.onReport).map((f) => ({
          ...f?.configuration,
          id: f.id,
          onReport: f.onReport,
        }));

        setDashboardFilters({ [project.id]: formattedFilters });
      }
    }
  }, [project]);

  useEffect(() => {
    if (project.id
      && (newChanges.backgroundColor !== project.backgroundColor
      || newChanges.titleColor !== project.titleColor
      || newChanges.dashboardTitle !== project.dashboardTitle
      || newChanges.description !== project.description
      || newChanges.logoLink !== project.logoLink
      || ((newChanges.headerCode || project.headerCode !== null)
        && newChanges.headerCode !== project.headerCode))
    ) {
      setIsSaved(false);
    }
  }, [newChanges]);

  useEffect(() => {
    setLayouts(getLayouts(charts));
  }, [charts]);

  useEffect(() => {
    setChartFilters((currentChartFilters) => {
      const nextChartFilters = {};

      Object.keys(currentChartFilters || {}).forEach((chartId) => {
        if (charts.some((chart) => `${chart.id}` === `${chartId}`)) {
          nextChartFilters[chartId] = currentChartFilters[chartId];
        }
      });

      return JSON.stringify(currentChartFilters) === JSON.stringify(nextChartFilters)
        ? currentChartFilters
        : nextChartFilters;
    });
  }, [charts]);

  const _fetchProject = (providedPassword) => {
    const password = providedPassword || searchParams.get("pass") || searchParams.get("password");
    if (password) window.localStorage.setItem("reportPassword", password);

    loadRequest.current?.abort();
    setLoading(true);
    setProject({});
    dispatch(setCharts([]));
    const request = dispatch(getPublicDashboard({
      brewName: params.brewName,
      configurationOnly: true,
      password, 
      token: searchParams.get("token"),
      queryParams: _getReportQueryParams()
    }));
    loadRequest.current = request;
    request.then((data) => {
        if (request !== loadRequest.current || data.meta.aborted) return;
        if (data.error) {
          if (data.error.message === "403") {
            if (passwordRequired) {
              toast.error("The password you entered is incorrect.");
            }
            setPasswordRequired(true);
          } else if (data.error.message === "401") {
            setNotAuthorized(true);
            window.location.pathname = "/login";
          } else {
            setNoCharts(true);
          }

          setLoading(false);
        } else {
          setAcceptedPassword(password || "");
          setAcceptedAccessKey(`${params.brewName}?${searchParams}`);
          setNoCharts(false);
          setDashboardFilters({ [data.payload.id]: (data.payload.DashboardFilters || []).filter((filter) => filter.onReport).map((filter) => ({
            ...filter.configuration, id: filter.id, onReport: filter.onReport,
          })) });
          setProject(data.payload);
          setLoading(false);
          setNotAuthorized(false);
          setPasswordRequired(false);

          // now get the project (mainly to check if the user can edit)
          dispatch(getProject({ project_id: data.payload?.id, configurationOnly: true }))
            .then((projectData) => {
              if (request !== loadRequest.current) return;
              if (!projectData.payload) throw new Error(404);

              setProject({ ...projectData.payload });
              setEditorVisible(true);
            })
            .catch(() => {});
          }
      });
  };

  const _checkSearchParamsForFilters = () => {
    // URL variables are now handled by the backend based on SharePolicy
    // This function is kept for potential future dashboard filter handling
    // but URL variables processing is no longer needed here
    return;
  };

  const _checkSearchParamsForFields = () => {
    // Field filters from URL are now handled by the backend based on SharePolicy
    // This function is kept for potential future dashboard filter handling
    // but URL field processing is no longer needed here
    return;
  };

  const _isOnReport = () => {
    return charts.filter((c) => c.onReport).length > 0;
  };

  const _onSaveChanges = () => {
    setSaveLoading(true);
    const updateData = clone(newChanges);
    if (updateData.logo) delete updateData.logo;

    dispatch(updateProject({ project_id: project.id, data: updateData }))
      .then(async () => {
        if (typeof newChanges.logo === "object" && newChanges.logo !== null) {
          await dispatch(updateProjectLogo({ project_id: project.id, logo: newChanges.logo }));
        }

        setSaveLoading(false);
        _fetchProject();
        setIsSaved(true);
        toast.success("The report has been updated!");
      })
      .catch(() => {
        toast.error("Oh no! We couldn't update the dashboard. Please try again");
      });
  };

  const _onRefreshCharts = ({
    refresh = true,
    getCache = false,
    cacheOnly = false,
    showLoading = true,
  } = {}) => {
    const runtimeCharts = charts.filter((chart) => chart.type !== "markdown" && !chart.initialDataPending && chart.onReport && !chart.draft);

    if (runtimeCharts.length === 0) {
      if (showLoading) setRefreshLoading(false);
      return Promise.resolve("done");
    }

    if (showLoading) setRefreshLoading(true);
    return _processChartBatches(runtimeCharts, dashboardFilters, chartFilters, { refresh, getCache, cacheOnly })
      .then(() => {
        if (showLoading) setRefreshLoading(false);
      })
      .catch(() => {
        if (showLoading) setRefreshLoading(false);
      });
  };

  const _canAccess = (role) => {
    const team = teams.filter((t) => t.id === project.team_id)[0];
    if (!team) return false;
    const canReallyAccess = canAccess(role, user.id, team.TeamRoles);
    return canReallyAccess;
  };

  const _onLoadLogo = ({ target: img }) => {
    const aspectRatio = img.naturalWidth / img.naturalHeight;
    setLogoAspectRatio(aspectRatio);
  };
  const _buildRuntimeRequest = (chart, currentFilters = dashboardFilters, currentChartFilters = chartFilters) => {
    return buildChartRuntimeRequest({
      chart,
      dashboardFilters: currentFilters?.[project.id] || [],
      chartFilters: currentChartFilters?.[chart.id] || [],
    });
  };

  const _runChartRequest = (
    chart,
    currentFilters = dashboardFilters,
    currentChartFilters = chartFilters,
    { refresh = false, getCache = false, cacheOnly = false } = {}
  ) => {
    if (!chart || chart.type === "markdown") return Promise.resolve(null);

    const runtimeRequest = _buildRuntimeRequest(chart, currentFilters, currentChartFilters);
    const shouldClearRuntimeState = !runtimeRequest.hasRuntimeFilters && Boolean(chart.filterMetadata);

    if (!refresh && !getCache && !cacheOnly && !shouldClearRuntimeState && !runtimeRequest.hasRuntimeFilters) {
      return Promise.resolve(null);
    }

    if (!refresh && !getCache && !cacheOnly && shouldSkipFiltering(chart, runtimeRequest.filters, runtimeRequest.variables)) {
      return Promise.resolve(null);
    }

    if (refresh && !runtimeRequest.hasRuntimeFilters) {
      return dispatch(runQueryOnPublic({
        chart_id: chart.id,
        password: window.localStorage.getItem("reportPassword"),
        shareToken: searchParams.get("token"),
        accessToken: searchParams.get("accessToken"),
        queryParams: _getReportQueryParams(),
      })).catch(() => null);
    }

    return dispatch(runQueryWithFilters({
      project_id: project.id,
      chart_id: chart.id,
      filters: runtimeRequest.filters,
      variables: runtimeRequest.variables,
      shareToken: searchParams.get("token"),
      password: window.localStorage.getItem("reportPassword"),
      accessToken: searchParams.get("accessToken"),
      queryParams: _getReportQueryParams(),
      refresh,
      getCache,
      cacheOnly,
    })).catch(() => null);
  };

  const _processChartBatches = (chartsToProcess, currentFilters = dashboardFilters, currentChartFilters = chartFilters, options = {}, index = 0, batchSize = 5) => {
    if (index >= chartsToProcess.length) return Promise.resolve("done");

    const batch = chartsToProcess.slice(index, index + batchSize);
    return Promise.all(batch.map((chart) => _runChartRequest(chart, currentFilters, currentChartFilters, options)))
      .then(() => _processChartBatches(chartsToProcess, currentFilters, currentChartFilters, options, index + batchSize, batchSize));
  };

  const _onChartFilterChange = (chartId, nextFilters) => {
    const updatedChartFilters = {
      ...chartFilters,
      [chartId]: nextFilters,
    };

    if (!nextFilters || nextFilters.length === 0) {
      delete updatedChartFilters[chartId];
    }

    setChartFilters(updatedChartFilters);
  };

  const _onApplyFilterValue = (filters) => {
    // URL variables are now handled by the backend, just apply dashboard filters
    setDashboardFilters(filters);
  };

  const _onRemoveFilter = () => {
    // No need to do anything here since we don't store filters in localStorage
  };

  if (loading && !project?.id && !noCharts) {
    return (
      <>
        <Helmet>
          <style type="text/css">
            {`
            body, html {
              background-color: transparent;
            }

            #root {
              background-color: transparent;
            }
          `}
          </style>
        </Helmet>
        <div style={styles.container} className="items-center">
          <div className="h-8" />
          <Row align="center" justify="center">
            <CupLoader label="Loading" />
          </Row>
        </div>
      </>
    );
  }

  if (notAuthorized || passwordRequired) {
    return (
      <div>
        <Helmet>
          <title>
            {newChanges.dashboardTitle || project.dashboardTitle || project.name || "HabitaData dashboard"}
          </title>
          <meta name="description" content={project.description || newChanges.description || "HabitaData dashboard"} />
          <meta name="robots" content="noindex" />
          <meta name="og:title" content={newChanges.dashboardTitle || project.dashboardTitle || project.name || "HabitaData dashboard"} />
          <meta name="og:description" content={project.description || newChanges.description || "HabitaData dashboard"} />

          {(newChanges?.headerCode || project?.headerCode) && !removeStyling && (
            <style type="text/css">{newChanges.headerCode || project.headerCode}</style>
          )}
          <style type="text/css">
            {`
            // body {
            //   background-color: ${blue};
            // }
          `}
          </style>
        </Helmet>

        {passwordRequired && (
          <div className="container mx-auto max-w-xl p-16">
            <Row justify="center">
              <Text size="h3">
                Please enter the password to access this report
              </Text>
            </Row>
            <div className="h-4" />

            <Row>
              <Input
                placeholder="Enter the password here"
                value={reportPassword}
                type="password"
                onChange={(e) => setReportPassword(e.target.value)}
                size="lg"
                fullWidth
                variant="secondary"
              />
            </Row>
            <div className="h-4" />
            <Row>
              <Button
                variant="primary"
                loading={loading}
                onPress={() => _fetchProject(reportPassword)}
                size="lg"
              >
                Access report
              </Button>
            </Row>
          </div>
        )}
      </div>
    );
  }

  if (noCharts && user.id) {
    return (
      <div>
        <Container justify="center" className={"mt-20"}>
          <Row justify="center">
            <Text size="h1">
              {"This report does not contain any charts"}
            </Text>
          </Row>
          <div className="h-2" />
          <Row justify="center">
            <Text b>
              {"Head back to your dashboard and add charts to the report from the individual chart settings menu."}
            </Text>
          </Row>
          <div className="h-8" />
          <Row justify="center">
            <Button
              onPress={() => window.history.back()}
              variant="primary"
              size="lg"
            >
              <LuChevronLeft />
              Go back
            </Button>
          </Row>
          <div className="h-2" />
          <Row justify="center">
            <img
              src={instructionDashboard}
              height={500}
              width={1000}
              alt="How to add charts to your public dashboard"
              className="p-[15px]"
              style={{ filter: "drop-shadow(1px 5px 5px rgba(0, 0, 0, 0.5))" }}
            />
          </Row>
        </Container>
      </div>
    );
  }

  if (noCharts && !user.id) {
    return (
      <div>
        <div className="container mx-auto pt-16">
          <Row justify="center">
            <Text size="h3">{"This dashboard does not contain any public charts"}</Text>
          </Row>
          <div className="h-4" />
        </div>
      </div>
    );
  }

  return (
    <div className="dashboard-container" data-dashboard-loading={loading || !project.id || charts.some((chart) => chart.onReport && !chart.draft && chart.initialDataPending)}>
      <Helmet>
        <title>
          {newChanges.dashboardTitle || project.dashboardTitle || project.name || "HabitaData dashboard"}
        </title>
        <meta name="description" content={project.description || newChanges.description || "HabitaData dashboard"} />
        <meta name="robots" content="noindex" />
        <meta name="og:title" content={newChanges.dashboardTitle || project.dashboardTitle || project.name || "HabitaData dashboard"} />
        <meta name="og:description" content={project.description || newChanges.description || "HabitaData dashboard"} />
        <meta name="og:image" content={project.logo ? `${API_HOST}/${project.logo}` : logo} />
        <meta name="og:url" content={window.location.href} />
        <meta name="og:type" content="website" />
        <meta name="og:site_name" content={project.name || "HabitaData dashboard"} />
        <meta name="og:locale" content="en_US" />
        {(newChanges?.headerCode || project?.headerCode) && !removeStyling && (
          <style type="text/css">{newChanges.headerCode || project.headerCode}</style>
        )}
        <style type="text/css">
          {`
            html, body {
              background-color: ${removeStyling ? (isDark ? "#000000" : "#FFFFFF") : (newChanges.backgroundColor)} !important;
            }
          `}
        </style>
      </Helmet>

      {editorVisible && !preview && (
        <aside className="fixed top-0 left-0 z-40 w-16 h-screen" aria-label="Sidebar">
          <div className="h-full px-3 py-2 overflow-y-auto bg-gray-50 dark:bg-gray-800">
            <div className="flex flex-col gap-4 p-2">
              <div>
                <Tooltip>
                  <Tooltip.Trigger>
                    <LinkDom to={`/${project.team_id}/${project.id}/dashboard`}>
                      <Link className="text-foreground cursor-pointer">
                        <LuSquareArrowLeft size={26} className="text-foreground" />
                      </Link>
                    </LinkDom>
                  </Tooltip.Trigger>
                  <Tooltip.Content placement="right end">Back to your dashboard</Tooltip.Content>
                </Tooltip>
              </div>

              <Separator />

              <div>
                <Tooltip>
                  <Tooltip.Trigger>
                    <Link className="text-foreground cursor-pointer" onPress={() => setPreview(true)}>
                      <LuEye size={26} className="text-foreground" />
                    </Link>
                  </Tooltip.Trigger>
                  <Tooltip.Content placement="right end">Preview dashboard</Tooltip.Content>
                </Tooltip>
              </div>

              {project?.id && _canAccess("projectEditor") && (
                <>
                  <div>
                    <Tooltip>
                      <Tooltip.Trigger>
                        <Link className="text-foreground cursor-pointer">
                          <div {...getRootProps()}>
                            <input {...getInputProps()} />
                            <LuImagePlus size={26} className="text-foreground" />
                          </div>
                        </Link>
                      </Tooltip.Trigger>
                      <Tooltip.Content placement="right end">Change logo</Tooltip.Content>
                    </Tooltip>
                  </div>
                  <div>
                    <Popover>
                      <Popover.Trigger>
                        <Link className="text-foreground cursor-pointer">
                          <LuPalette size={26} className="text-foreground" />
                        </Link>
                      </Popover.Trigger>
                      <Popover.Content placement="right-end">
                        <Popover.Dialog>
                          <div className="flex flex-col gap-3 p-4">
                            <ColorPickerControl
                              ariaLabel="Background color"
                              fallbackColor="#FFFFFF"
                              onChange={(color) => {
                                setNewChanges((current) => ({ ...current, backgroundColor: color }));
                              }}
                              presetColors={defaultColors}
                              value={newChanges.backgroundColor}
                            />

                            <Separator />

                            <ColorPickerControl
                              ariaLabel="Text color"
                              fallbackColor="#000000"
                              onChange={(color) => {
                                setNewChanges((current) => ({ ...current, titleColor: color }));
                              }}
                              presetColors={defaultColors}
                              value={newChanges.titleColor}
                            />
                          </div>
                        </Popover.Dialog>
                      </Popover.Content>
                    </Popover>
                  </div>

                  <div>
                    <Tooltip>
                      <Tooltip.Trigger>
                        <Link className="text-foreground cursor-pointer" onPress={() => setEditingTitle(true)}>
                          <LuClipboardPen size={26} className="text-foreground" />
                        </Link>
                      </Tooltip.Trigger>
                      <Tooltip.Content placement="right end">Report settings</Tooltip.Content>
                    </Tooltip>
                  </div>

                  <div>
                    <Tooltip>
                      <Tooltip.Trigger>
                        <Link className="text-foreground cursor-pointer" onPress={() => setShowSettings(true)}>
                          <LuShare size={26} className="text-foreground" />
                        </Link>
                      </Tooltip.Trigger>
                      <Tooltip.Content placement="right end">Sharing settings</Tooltip.Content>
                    </Tooltip>
                  </div>
                </>
              )}
            </div>
          </div>
        </aside>
      )}

      <div className={editorVisible && !preview ? "ml-16" : ""}>
        {!removeHeader && (
          <header
            className="header grow-0 flex w-full max-w-full flex-row items-center justify-between border-b border-divider"
            style={{ backgroundColor: removeStyling ? (isDark ? "#000000" : "#FFFFFF") : (newChanges.backgroundColor || project.backgroundColor || "#FFFFFF") }}
          >
            <div className="flex min-w-0 flex-1 flex-row items-center gap-4">
                {editorVisible && !preview && (
                  <div className="dashboard-logo-container" style={{ height: 45, width: 45 * logoAspectRatio }}>
                    <img
                      onLoad={_onLoadLogo}
                      className="dashboard-logo"
                      src={logoPreview || newChanges.logo || logo}
                      alt={`${project.name} Logo`}
                      height={45}
                      width={45 * logoAspectRatio}
                    />
                  </div>
                )}

                {(!editorVisible || preview) && (
                  <div className="dashboard-logo-container" style={{ height: 45, width: 45 * logoAspectRatio }}>
                    <a
                      href={newChanges.logoLink || project.logoLink || "#"}
                      target="_blank"
                      rel="noreferrer"
                    >
                      <img
                        onLoad={_onLoadLogo}
                        className="dashboard-logo"
                        src={project.logo ? `${API_HOST}/${project.logo}` : logo}
                        alt={`${project.name} Logo`}
                        height={45}
                        width={45 * logoAspectRatio}
                      />
                    </a>
                  </div>
                )}

                <div className="flex flex-col max-w-[calc(100vw-100px)]">
                  <span
                    className="text-lg font-bold truncate"
                    style={{ color: removeStyling ? (isDark ? "#FFFFFF" : "#000000") : (newChanges.titleColor || project.titleColor || "#000000") }}
                  >
                    {newChanges.dashboardTitle || project.dashboardTitle || project.name}
                  </span>
                  {!editorVisible && project.description && (
                    <span
                      className="dashboard-sub-title truncate"
                      style={{ color: removeStyling ? (isDark ? "#FFFFFF" : "#000000") : (newChanges.titleColor || project.titleColor || "#000000") }}
                    >
                      {project.description}
                    </span>
                  )}
                  {editorVisible && newChanges.description && (
                    <span
                      className="dashboard-sub-title truncate"
                      style={{ color: removeStyling ? (isDark ? "#FFFFFF" : "#000000") : (newChanges.titleColor || project.titleColor || "#000000") }}
                    >
                      {newChanges.description}
                    </span>
                  )}
                </div>
              </div>
          </header>
        )}

        <div className="absolute top-4 right-4 z-50">
          {!isSaved && !preview && project?.id && _canAccess("projectEditor") && (
            <div className="hidden sm:block">
              <Button
                variant="primary"
                isPending={saveLoading}
                onPress={_onSaveChanges}
              >
                {saveLoading ? <ButtonSpinner /> : null}
                Save changes
                {!saveLoading ? <LuCircleCheck /> : null}
              </Button>
            </div>
          )}
          {preview && (
            <div>
              <Button
                onPress={() => setPreview(false)}
                variant="tertiary"
              >
                Exit preview
                <LuCircleX />
              </Button>
            </div>
          )}

          {project?.Team?.allowReportRefresh && (
            <div className="hidden sm:block">
              <Button
                onPress={() => _onRefreshCharts()}
                isPending={refreshLoading}
                size="sm"
                variant="primary"
              >
                {refreshLoading ? <ButtonSpinner /> : null}
                Refresh charts
                {!refreshLoading ? <LuRefreshCw /> : null}
              </Button>
            </div>
          )}
        </div>

        {charts && charts.length > 0 && _isOnReport() && (
          <div className="main-container relative p-2 pt-4 pb-10 md:pt-4 md:pb-10 md:pl-4 md:pr-4">
            {loading && charts.length === 0 && (
              <Container style={styles.container}>
                <div className="h-8" />
                <Row align="center" justify="center">
                  <CupLoader label="Loading" />
                </Row>
              </Container>
            )}

            {dashboardFilters?.[project.id]?.length > 0 && (
              <div className="flex flex-col sm:flex-row gap-2 items-start sm:items-center bg-background p-2 mx-2 rounded-lg border-1 border-divider">
                {!filterLoading && (
                  <div className="flex flex-row items-center gap-2">
                    <LuListFilter size={22} />
                    <div className="block sm:hidden text-sm">Filters</div>
                  </div>
                )}
                {filterLoading && (
                  <Spinner size="sm" aria-label="Loading" />
                )}
                <DashboardFilters
                  filters={dashboardFilters}
                  projectId={project.id}
                  onRemoveFilter={_onRemoveFilter}
                  onApplyFilterValue={_onApplyFilterValue}
                  onReport
                />
              </div>
            )}

            {layouts && charts?.length > 0 && (
              <div className="w-full">
                <ResponsiveGridLayout
                  className="layout"
                  layouts={layouts}
                  breakpoints={widthSize}
                  cols={cols}
                  margin={margin}
                  compactType={null}
                  rowHeight={rowHeight}
                  isDraggable={false}
                  isResizable={false}
                >
                  {getReportOrder(charts, project.layoutOrder).map((id) => charts.find((chart) => String(chart.id) === id)).filter((c) => !c.draft && c.onReport).map((chart) => (
                    <div key={chart.id}>
                      <div className="h-full" data-chart-id={chart.id} ref={observeChart}>
                        {chart.type === "markdown" ? (
                          <TextWidget
                            isPublic
                            chart={chart}
                            onEditLayout={() => {}}
                            editingLayout={false}
                            onCancelChanges={() => {}}
                            onSaveChanges={() => {}}
                            onEditContent={() => {}}
                          />
                        ) : (
                          <DashboardChartContent
                            chart={chart}
                            loading={Boolean(chart.initialDataPending || !shouldSkipFiltering(chart, _buildRuntimeRequest(chart).filters, _buildRuntimeRequest(chart).variables))}
                            onRetry={() => retryChart(chart.id)}
                          >
                            <Chart
                              isPublic
                              chart={chart}
                              charts={charts}
                              deferRendering={!searchParams.has("accessToken")}
                              className="chart-card"
                              dashboardFilters={dashboardFilters?.[project.id] || []}
                              chartFilters={chartFilters?.[chart.id] || []}
                              onAddChartFilter={_onChartFilterChange}
                              onClearChartFilter={_onChartFilterChange}
                              onRefreshRuntimeChart={(chartId, options = {}) => {
                                const selectedChart = charts.find((chartItem) => chartItem.id === chartId);
                                if (!selectedChart) return Promise.resolve(null);
                                return _runChartRequest(selectedChart, dashboardFilters, chartFilters, options);
                              }}
                              showExport={project.Team?.allowReportExport}
                              password={project.password || window.localStorage.getItem("reportPassword")}
                            />
                          </DashboardChartContent>
                        )}
                      </div>
                    </div>
                  ))}
                </ResponsiveGridLayout>
              </div>
            )}

            {project.Team && project.Team.showBranding && (
              <div className="footer-content mt-4 pr-4 flex justify-end">
                <Link
                  className={`flex items-start !text-[${removeStyling ? "#000000" : (newChanges.titleColor || project.titleColor || "#000000")}]`}
                  href={"https://chartbrew.com?ref=chartbrew_report"}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  <span className="text-sm" style={{ color: removeStyling ? "#000000" : (newChanges.titleColor || project.titleColor || "#000000") }}>
                    {"Powered by "}
                  </span> 
                  <div className="w-2" />
                  <span className="text-sm" style={{ color: removeStyling ? "#000000" : (newChanges.titleColor || project.titleColor || "#000000") }}>
                    <strong>{"Chart"}</strong>
                  </span>
                  <span className="text-sm" style={{ color: removeStyling ? "#000000" : (newChanges.titleColor || project.titleColor || "#000000") }}>
                    {"brew"}
                  </span>
                </Link>
              </div>
            )}
          </div>
        )}
      </div>

      <Modal>
        <Modal.Backdrop isOpen={editingTitle} onOpenChange={setEditingTitle}>
          <Modal.Container>
            <Modal.Dialog className="sm:max-w-2xl">
              <Modal.Header>
            <Text size="h4">Edit the title and description</Text>
              </Modal.Header>
              <Modal.Body>
            <Row>
              <Input
                label="Dashboard title"
                placeholder="Enter your dashboard title"
                value={newChanges.dashboardTitle}
                onChange={(e) => {
                  setNewChanges({ ...newChanges, dashboardTitle: e.target.value });
                }}
                variant="secondary"
                fullWidth
              />
            </Row>
            <Row>
              <Input
                label="Dashboard description"
                placeholder="Enter a short description"
                value={newChanges.description}
                onChange={(e) => {
                  setNewChanges({ ...newChanges, description: e.target.value });
                }}
                variant="secondary"
                fullWidth
              />
            </Row>
            <Row>
              <Input
                label="Company website URL"
                placeholder="https://example.com"
                value={newChanges.logoLink}
                onChange={(e) => {
                  setNewChanges({ ...newChanges, logoLink: e.target.value });
                }}
                variant="secondary"
                fullWidth
              />
            </Row>
            <div className="h-2" />
            <Separator />
            <div className="h-2" />
            <Row>
              <Text b>Custom CSS</Text>
            </Row>
            <Row>
              <Text size={"sm"}>Some of the main classes on the page:</Text>
            </Row>
            <Row wrap="wrap" className={"gap-1"}>
              <Chip>.main-container</Chip>
              <Chip>.title-container</Chip>
              <Chip>.dashboard-title</Chip>
              <Chip>.dashboard-sub-title</Chip>
              <Chip>.chart-grid</Chip>
              <Chip>.chart-container</Chip>
              <Chip>.chart-card</Chip>
            </Row>
            <Row>
              <div style={{ width: "100%" }}>
                <AceEditor
                  mode="css"
                  theme={isDark ? "one_dark" : "tomorrow"}
                  height="200px"
                  width="none"
                  value={newChanges.headerCode}
                  style={{ borderRadius: 10 }}
                  onChange={(value) => {
                    setNewChanges({ ...newChanges, headerCode: value });
                  }}
                  name="queryEditor"
                  editorProps={{ $blockScrolling: true }}
                  className="rounded-md border-1 border-solid border-content3"
                />
              </div>
            </Row>
              </Modal.Body>
              <Modal.Footer>
            <Button
              variant="primary"
              onPress={() => setEditingTitle(false)}
            >
              Preview changes
            </Button>
              </Modal.Footer>
            </Modal.Dialog>
          </Modal.Container>
        </Modal.Backdrop>
      </Modal>

      {project && (
        <SharingSettings
          open={showSettings}
          onClose={() => setShowSettings(false)}
          onReport={true}
        />
      )}
    </div>
  );
}

const styles = {
  container: {
    flex: 1,
    flexGrow: 1,
    // backgroundColor: blue,
    height: window.innerHeight,
    paddingBottom: 100,
  },
  mainContent: {
    marginTop: 0,
  },
  dashboardTitle: (color) => ({
    color: color || "black",
    textAlign: "center",
  }),
  logoContainer: {
    position: "absolute",
    top: 0,
    left: 0,
    cursor: "pointer",
  },
  logoContainerMobile: {
    // padding: 20,
    cursor: "pointer",
  },
  previewBtn: {
    position: "absolute",
    top: 20,
    right: 20,
    zIndex: 10,
  },
  refreshBtn: (isMenuVisible) => ({
    position: "absolute",
    top: isMenuVisible ? 90 : 20,
    right: 20,
    zIndex: 10,
  }),
  mainContainer: (mobile) => ({
    padding: mobile ? 0 : 20,
    paddingTop: 20,
    paddingBottom: 20,
    position: "relative",
  })
};

export default PublicDashboard;
