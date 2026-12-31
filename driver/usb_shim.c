/* Narrow libusb-1.0 binding for the DYMO LabelWriter 5-series driver.
 *
 * All device discovery, interface claiming, endpoint selection and bulk I/O
 * live here so the Blood layer only deals with byte slices and small result
 * codes: 0 ok, negative transport error (-1 timeout, -2 stall, -3 disconnected,
 * -4 I/O, -5 not found).
 */
#include <libusb-1.0/libusb.h>
#include <stddef.h>
#include <stdint.h>
#include <stdlib.h>
#include <string.h>

#define DYMO_VID 0x0922u
#define DYMO_PID_LW550 0x0028u
#define DYMO_PID_LW550_TURBO 0x0029u
#define DYMO_PID_LW5XL 0x002Au
#define DYMO_PRODUCT_CAP 128u

typedef struct dymo_usb_device {
    libusb_device_handle *handle;
    int interface_number;
    uint8_t endpoint_in;
    uint8_t endpoint_out;
    char product[DYMO_PRODUCT_CAP];
} dymo_usb_device;

static int dymo_supported_pid(uint16_t pid) {
    return pid == DYMO_PID_LW550 || pid == DYMO_PID_LW550_TURBO || pid == DYMO_PID_LW5XL;
}

static int dymo_usb_ready(void) {
    static int initialized = 0;
    if (!initialized) {
        if (libusb_init(NULL) != 0) return 0;
        initialized = 1;
    }
    return 1;
}

static int dymo_map_error(int rc) {
    switch (rc) {
        case LIBUSB_ERROR_TIMEOUT:
            return -1;
        case LIBUSB_ERROR_PIPE:
            return -2;
        case LIBUSB_ERROR_NO_DEVICE:
            return -3;
        default:
            return -4;
    }
}

/* Finds the first matching 5-series device, optionally filtered by bus/address
 * (negative values mean "any"). Returns 0 when found, -5 when absent. */
int dymo_usb_find(int bus, int address, int *out_bus, int *out_addr, int *out_pid) {
    if (!dymo_usb_ready()) return -4;
    libusb_device **list = NULL;
    ssize_t count = libusb_get_device_list(NULL, &list);
    if (count < 0) return -4;
    int result = -5;
    for (ssize_t i = 0; i < count; i++) {
        libusb_device *dev = list[i];
        struct libusb_device_descriptor desc;
        if (libusb_get_device_descriptor(dev, &desc) != 0) continue;
        if (desc.idVendor != DYMO_VID || !dymo_supported_pid(desc.idProduct)) continue;
        int dev_bus = libusb_get_bus_number(dev);
        int dev_addr = libusb_get_device_address(dev);
        if (bus >= 0 && dev_bus != bus) continue;
        if (address >= 0 && dev_addr != address) continue;
        if (out_bus) *out_bus = dev_bus;
        if (out_addr) *out_addr = dev_addr;
        if (out_pid) *out_pid = (int)desc.idProduct;
        result = 0;
        break;
    }
    libusb_free_device_list(list, 1);
    return result;
}

static libusb_device *dymo_find_device(libusb_device **list, ssize_t count, int bus, int address) {
    for (ssize_t i = 0; i < count; i++) {
        libusb_device *dev = list[i];
        struct libusb_device_descriptor desc;
        if (libusb_get_device_descriptor(dev, &desc) != 0) continue;
        if (desc.idVendor != DYMO_VID || !dymo_supported_pid(desc.idProduct)) continue;
        int dev_bus = libusb_get_bus_number(dev);
        int dev_addr = libusb_get_device_address(dev);
        if (bus >= 0 && dev_bus != bus) continue;
        if (address >= 0 && dev_addr != address) continue;
        return dev;
    }
    return NULL;
}

/* Opens and configures a matching device. Returns NULL on any failure. */
void *dymo_usb_open(int bus, int address) {
    if (!dymo_usb_ready()) return NULL;
    libusb_device **list = NULL;
    ssize_t count = libusb_get_device_list(NULL, &list);
    if (count < 0) return NULL;
    libusb_device *dev = dymo_find_device(list, count, bus, address);
    if (!dev) {
        libusb_free_device_list(list, 1);
        return NULL;
    }
    libusb_device_handle *handle = NULL;
    int rc = libusb_open(dev, &handle);
    libusb_free_device_list(list, 1);
    if (rc != 0 || !handle) return NULL;

    struct libusb_device_descriptor desc;
    if (libusb_get_device_descriptor(dev, &desc) != 0) {
        libusb_close(handle);
        return NULL;
    }

    struct libusb_config_descriptor *config = NULL;
    if (libusb_get_active_config_descriptor(dev, &config) != 0) {
        libusb_set_configuration(handle, 1);
        if (libusb_get_active_config_descriptor(dev, &config) != 0) {
            libusb_close(handle);
            return NULL;
        }
    }

    int intf_number = -1;
    uint8_t ep_in = 0;
    uint8_t ep_out = 0;
    for (int i = 0; i < config->bNumInterfaces && intf_number < 0; i++) {
        const struct libusb_interface *intf = &config->interface[i];
        for (int a = 0; a < intf->num_altsetting; a++) {
            const struct libusb_interface_descriptor *alt = &intf->altsetting[a];
            if (alt->bInterfaceClass != LIBUSB_CLASS_PRINTER) continue;
            uint8_t found_in = 0;
            uint8_t found_out = 0;
            for (int e = 0; e < alt->bNumEndpoints; e++) {
                const struct libusb_endpoint_descriptor *ep = &alt->endpoint[e];
                if ((ep->bmAttributes & LIBUSB_TRANSFER_TYPE_MASK) != LIBUSB_TRANSFER_TYPE_BULK) continue;
                if (ep->bEndpointAddress & 0x80) {
                    if (!found_in) found_in = ep->bEndpointAddress;
                } else if (!found_out) {
                    found_out = ep->bEndpointAddress;
                }
            }
            if (found_in && found_out) {
                intf_number = alt->bInterfaceNumber;
                ep_in = found_in;
                ep_out = found_out;
                break;
            }
        }
    }
    libusb_free_config_descriptor(config);
    if (intf_number < 0) {
        libusb_close(handle);
        return NULL;
    }

    libusb_set_auto_detach_kernel_driver(handle, 1);
    if (libusb_kernel_driver_active(handle, intf_number) == 1) {
        libusb_detach_kernel_driver(handle, intf_number);
    }
    if (libusb_claim_interface(handle, intf_number) != 0) {
        libusb_close(handle);
        return NULL;
    }

    dymo_usb_device *out = calloc(1, sizeof(*out));
    if (!out) {
        libusb_release_interface(handle, intf_number);
        libusb_close(handle);
        return NULL;
    }
    out->handle = handle;
    out->interface_number = intf_number;
    out->endpoint_in = ep_in;
    out->endpoint_out = ep_out;
    if (desc.iProduct > 0) {
        int n = libusb_get_string_descriptor_ascii(
            handle, desc.iProduct, (unsigned char *)out->product, DYMO_PRODUCT_CAP - 1);
        if (n < 0) out->product[0] = '\0';
    }
    return out;
}

int dymo_usb_product(void *ptr, unsigned char *buf, size_t cap) {
    dymo_usb_device *dev = (dymo_usb_device *)ptr;
    if (!dev || !buf || cap == 0) return -4;
    size_t n = strlen(dev->product);
    if (n >= cap) n = cap - 1;
    memcpy(buf, dev->product, n);
    buf[n] = '\0';
    return (int)n;
}

int dymo_usb_write(void *ptr, const unsigned char *data, size_t len, unsigned int timeout_ms) {
    dymo_usb_device *dev = (dymo_usb_device *)ptr;
    if (!dev || (!data && len > 0)) return -4;
    int transferred = 0;
    int rc = libusb_bulk_transfer(dev->handle, dev->endpoint_out, (unsigned char *)data,
                                  (int)len, &transferred, timeout_ms);
    if (rc != 0) return dymo_map_error(rc);
    return transferred;
}

int dymo_usb_read(void *ptr, unsigned char *buf, size_t max, unsigned int timeout_ms) {
    dymo_usb_device *dev = (dymo_usb_device *)ptr;
    if (!dev || !buf) return -4;
    int transferred = 0;
    int rc = libusb_bulk_transfer(dev->handle, dev->endpoint_in, buf,
                                  (int)max, &transferred, timeout_ms);
    if (rc != 0) return dymo_map_error(rc);
    return transferred;
}

void dymo_usb_clear_halt(void *ptr) {
    dymo_usb_device *dev = (dymo_usb_device *)ptr;
    if (!dev) return;
    libusb_clear_halt(dev->handle, dev->endpoint_in);
    libusb_clear_halt(dev->handle, dev->endpoint_out);
}

void dymo_usb_close(void *ptr) {
    dymo_usb_device *dev = (dymo_usb_device *)ptr;
    if (!dev) return;
    libusb_release_interface(dev->handle, dev->interface_number);
    libusb_close(dev->handle);
    free(dev);
}
